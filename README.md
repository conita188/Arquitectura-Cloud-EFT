# CleanMarket Fintech SpA — Plataforma Cloud Hibrida E-Commerce

## Descripcion

Plataforma e-commerce para comercializacion online de productos de higiene y limpieza. Arquitectura hibrida moderna que combina EKS (CRUD productos) con servicios serverless (carrito + ordenes), implementando buenas practicas AWS Well-Architected.

## Arquitectura TO-BE (Hibrida: EKS + Serverless)

| Capa | Componente | Servicio AWS | Configuracion |
|------|-----------|--------------|---------------|
| Frontend | Sitio web estatico | S3 Static Website | HTML, CSS, JS |
| API | Punto de entrada unico | API Gateway REST | Rutas → Lambda / ALB |
| Contenedores | CRUD Productos (4 pods) | EKS + ECR | GET, POST, PUT, DELETE → MySQL |
| Serverless | Carrito | Lambda Cart | CRUD carrito → DynamoDB |
| | Crear orden | Lambda Create-Order | Calcula total → SQS |
| | Procesar orden | Lambda Process-Order | Consumer SQS → MySQL |
| Mensajeria | Cola ordenes | SQS | Desacoplamiento + DLQ |
| BD NoSQL | Carrito temporal | DynamoDB | TTL 24h |
| BD Relacional | Productos + ordenes | RDS MySQL Multi-AZ | Failover automatico |
| Red | VPC Multi-AZ | VPC | 2 pub + 2 priv APP + 2 priv DATA |
| Seguridad | Firewalls | Security Groups | SG-ALB, SG-EKS, SG-RDS |
| Acceso privado | DynamoDB | VPC Endpoint Gateway | Sin salir a internet |
| Observabilidad | Monitoreo | CloudWatch | Container Insights |

## Estructura de Archivos

```
04-eft/desarrolloapp/
├── README.md                          (este archivo)
├── docker-compose.yml                 (prueba local)
├── init.sql                           (BD: productos limpieza + ordenes)
├── S3Frontend/
│   ├── index.html                     (con carrito + ordenes, branding CleanMarket)
│   ├── css/styles.css
│   └── js/app.js
├── microserviciosEKSBackend/
│   ├── get-products/  (Dockerfile, package.json, index.js)
│   ├── create-product/
│   ├── update-product/
│   └── delete-product/
├── lambda/
│   ├── procesar-carrito/
│   │   ├── index.js
│   │   └── package.json
│   ├── crear-orden/
│   │   ├── index.js
│   │   └── package.json
│   └── procesar-orden/
│       ├── index.js
│       └── package.json
├── k8s/
│   ├── namespace.yaml
│   ├── configmap.yaml
│   ├── secret.yaml
│   ├── get-products-deployment.yaml
│   ├── create-product-deployment.yaml
│   ├── update-product-deployment.yaml
│   ├── delete-product-deployment.yaml
│   ├── ingress.yaml
│   └── hpa.yaml
└── scripts/
    ├── ecr-push.sh
    └── deploy-guide.md                (guia paso a paso implementacion completa)
```

## Microservicios EKS (4 pods)

| Pod | Imagen ECR | Puerto | Endpoint |
|-----|-----------|--------|----------|
| get-products | cleanmarket-get-products:latest | 3001 | /api/products (GET) |
| create-product | cleanmarket-create-product:latest | 3002 | /api/products (POST) |
| update-product | cleanmarket-update-product:latest | 3003 | /api/products/:id (PUT) |
| delete-product | cleanmarket-delete-product:latest | 3004 | /api/products/:id (DELETE) |

## Funciones Lambda (3)

| Lambda | Funcion | Conecta a |
|--------|---------|-----------|
| cleanmarket-procesar-carrito | CRUD carrito | DynamoDB (tabla carrito-cleanmarket) |
| cleanmarket-crear-orden | Calcula total + publica en SQS | DynamoDB + SQS |
| cleanmarket-procesar-orden | Consumer SQS → guarda orden | SQS trigger → RDS MySQL |

## Datos de Prueba

5 productos de higiene y limpieza:
1. Detergente liquido 3L
2. Desinfectante multiuso 1L
3. Jabon liquido manos 500ml
4. Papel higienico 12 rollos
5. Limpiador pisos aroma lavanda 2L

## Variables de Entorno

| Variable | Valor local | Valor AWS |
|----------|-------------|-----------|
| DB_HOST | db | (RDS endpoint) |
| DB_USER | alumno | alumno |
| DB_PASS | alumno123 | alumno123 |
| DB_NAME | cleanmarket | cleanmarket |
| DB_PORT | 3306 | 3306 |
| TABLE_NAME | - | carrito-cleanmarket |
| QUEUE_URL | - | (SQS URL) |

---

# PARTE 1: PRUEBA LOCAL

## Requisitos

- Docker Desktop corriendo
- Terminal (PowerShell o CMD)

## Levantar aplicacion local

```bash
cd 04-eft/desarrolloapp/
docker compose build
docker compose up -d
docker compose ps
```

## Probar

- Frontend: http://localhost:8080
- API GET: http://localhost:3001/api/products
- API POST: http://localhost:3002/api/products
- API PUT: http://localhost:3003/api/products/1
- API DELETE: http://localhost:3004/api/products/1

## Pruebas CRUD (PowerShell)

```powershell
Invoke-RestMethod http://localhost:3001/api/products
Invoke-RestMethod -Method POST -Uri http://localhost:3002/api/products -ContentType "application/json" -Body '{"nombre":"Esponja multiuso","descripcion":"Esponja doble cara","precio":990,"stock":200,"categoria":"Limpieza"}'
Invoke-RestMethod -Method PUT -Uri http://localhost:3003/api/products/1 -ContentType "application/json" -Body '{"nombre":"Detergente 5L","descripcion":"Detergente concentrado","precio":8990,"stock":50,"categoria":"Detergentes"}'
Invoke-RestMethod -Method DELETE -Uri http://localhost:3004/api/products/6
```

## Detener

```bash
docker compose down -v
```

---

# PARTE 2: DESPLIEGUE EN AWS

Consultar **scripts/deploy-guide.md** para la guia completa de implementacion.

## Resumen de pasos

1. Crear VPC Multi-AZ + subredes + IGW + NAT GW
2. Crear Security Groups (SG-ALB, SG-EKS, SG-RDS)
3. Crear RDS MySQL Multi-AZ + ejecutar init.sql
4. Crear tabla DynamoDB (carrito-cleanmarket) + TTL
5. Crear cola SQS (ordenes-cleanmarket) + DLQ
6. Crear VPC Endpoint Gateway (DynamoDB)
7. Crear cluster EKS + Node Group
8. Build + push imagenes a ECR (ARM64)
9. Aplicar manifiestos K8s (4 pods + services + ingress + HPA)
10. Crear 3 funciones Lambda + configurar triggers
11. Crear API Gateway REST (8 rutas)
12. Crear bucket S3 + subir frontend
13. Validar flujo completo end-to-end

---

2026 - Disenador: Ignacio A. Pastenet M.
