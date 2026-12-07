# Guia de Implementacion — CleanMarket Fintech SpA (EFT)

## ARY1102 — Evaluacion Final Transversal

| Campo | Valor |
|-------|-------|
| Caso | CleanMarket Fintech SpA |
| Arquitectura | Hibrida: EKS (4 pods CRUD) + Serverless (3 Lambdas) |
| Region | us-east-1 |
| Namespace K8s | cleanmarket |

---

## Paso 1: Crear VPC Multi-AZ

- VPC: `cleanmarket-vpc` (10.0.0.0/22)
- 2 subredes publicas (AZ1a, AZ1b) — para ALB
- 2 subredes privadas APP (AZ1a, AZ1b) — para nodos EKS
- 2 subredes privadas DATA (AZ1a, AZ1b) — para RDS
- Internet Gateway
- NAT Gateway (en subred publica AZ1a)
- Route Tables configuradas

Tags para EKS:
```bash
aws ec2 create-tags --resources <SUBNET_PUB_1A> <SUBNET_PUB_1B> --tags Key=kubernetes.io/role/elb,Value=1
aws ec2 create-tags --resources <SUBNET_PRIV_APP_1A> <SUBNET_PRIV_APP_1B> --tags Key=kubernetes.io/role/internal-elb,Value=1
```

---

## Paso 2: Crear Security Groups

| SG | Inbound | Source |
|----|---------|--------|
| SG-ALB | TCP 80, 443 | 0.0.0.0/0 |
| SG-EKS | All traffic | SG-ALB + SG-EKS |
| SG-RDS | TCP 3306 | SG-EKS + SG-Lambda |

Crear SG-Lambda adicional para las funciones Lambda que acceden a RDS:
| SG | Inbound | Source |
|----|---------|--------|
| SG-Lambda | (sin inbound) | - |

Agregar a SG-RDS: TCP 3306 desde SG-Lambda.

---

## Paso 3: Crear RDS MySQL Multi-AZ

| Campo | Valor |
|-------|-------|
| DB identifier | cleanmarket-db |
| Engine | MySQL 8.0 |
| Instance | db.t4g.micro |
| Multi-AZ | Yes |
| VPC | cleanmarket-vpc |
| Subnet group | subredes privadas DATA |
| Security group | SG-RDS |
| Database name | cleanmarket |
| Master user | alumno |
| Master password | alumno123 |
| Encryption | Enabled |

Ejecutar init.sql:
```bash
mysql -h <RDS_ENDPOINT> -u alumno -palumno123 < init.sql
```

---

## Paso 4: Crear tabla DynamoDB

| Campo | Valor |
|-------|-------|
| Table name | carrito-cleanmarket |
| Partition key | userId (String) |
| Sort key | productId (String) |
| Capacity | On-demand |
| TTL attribute | expiresAt |

---

## Paso 5: Crear cola SQS

**Cola principal:**
| Campo | Valor |
|-------|-------|
| Name | ordenes-cleanmarket |
| Type | Standard |
| Visibility timeout | 60s |
| Message retention | 4 days |

**Dead Letter Queue:**
| Campo | Valor |
|-------|-------|
| Name | ordenes-cleanmarket-dlq |
| Max receives | 3 |

---

## Paso 6: Crear VPC Endpoint Gateway (DynamoDB)

| Campo | Valor |
|-------|-------|
| Service | com.amazonaws.us-east-1.dynamodb |
| VPC | cleanmarket-vpc |
| Route tables | Privadas APP |

---

## Paso 7: Crear cluster EKS

```bash
eksctl create cluster \
  --name cleanmarket-cluster \
  --region us-east-1 \
  --version 1.29 \
  --nodegroup-name cleanmarket-nodes \
  --node-type t4g.small \
  --nodes 2 \
  --nodes-min 2 \
  --nodes-max 4 \
  --managed \
  --vpc-private-subnets <SUBNET_PRIV_APP_1A>,<SUBNET_PRIV_APP_1B> \
  --vpc-public-subnets <SUBNET_PUB_1A>,<SUBNET_PUB_1B>
```

Configurar kubectl:
```bash
aws eks update-kubeconfig --name cleanmarket-cluster --region us-east-1
kubectl get nodes
```

---

## Paso 8: Build + Push imagenes a ECR

```bash
cd 04-eft/desarrolloapp/
chmod +x scripts/ecr-push.sh
./scripts/ecr-push.sh
```

---

## Paso 9: Aplicar manifiestos K8s

Actualizar `<ACCOUNT_ID>` y `<RDS_ENDPOINT>` en manifiestos:
```bash
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
RDS_ENDPOINT="cleanmarket-db.xxxxx.us-east-1.rds.amazonaws.com"

cd k8s/
sed -i "s/<ACCOUNT_ID>/$ACCOUNT_ID/g" *-deployment.yaml
sed -i "s/<RDS_ENDPOINT>/$RDS_ENDPOINT/g" configmap.yaml
```

Aplicar:
```bash
kubectl apply -f namespace.yaml
kubectl apply -f configmap.yaml
kubectl apply -f secret.yaml
kubectl apply -f get-products-deployment.yaml
kubectl apply -f create-product-deployment.yaml
kubectl apply -f update-product-deployment.yaml
kubectl apply -f delete-product-deployment.yaml
kubectl apply -f ingress.yaml
kubectl apply -f hpa.yaml

kubectl get pods -n cleanmarket
kubectl get ingress -n cleanmarket
```

---

## Paso 10: Crear funciones Lambda

### Lambda 1: cleanmarket-procesar-carrito
- Runtime: Node.js 18.x (arm64)
- Code: `lambda/procesar-carrito/index.js`
- Env: TABLE_NAME=carrito-cleanmarket
- Memory: 128 MB, Timeout: 30s
- Role: LabRole (o custom con DynamoDB access)

### Lambda 2: cleanmarket-crear-orden
- Runtime: Node.js 18.x (arm64)
- Code: `lambda/crear-orden/index.js`
- Env: TABLE_NAME=carrito-cleanmarket, QUEUE_URL=<SQS_URL>
- Memory: 128 MB, Timeout: 30s
- Role: LabRole (o custom con DynamoDB + SQS access)

### Lambda 3: cleanmarket-procesar-orden
- Runtime: Node.js 18.x (arm64)
- Code: `lambda/procesar-orden/index.js`
- Env: DB_HOST=<RDS_ENDPOINT>, DB_USER=alumno, DB_PASS=alumno123, DB_NAME=cleanmarket, TABLE_NAME=carrito-cleanmarket
- Memory: 256 MB, Timeout: 60s
- VPC: cleanmarket-vpc, subredes privadas APP, SG-Lambda
- Trigger: SQS (ordenes-cleanmarket), batch size 1
- Role: LabRole (o custom con SQS + DynamoDB + VPC access)

---

## Paso 11: Crear API Gateway REST

API name: `cleanmarket-api`

| Resource | Method | Integration | Backend |
|----------|--------|-------------|---------|
| /api/products | GET | HTTP Proxy | http://<ALB-DNS>/api/products |
| /api/products | POST | HTTP Proxy | http://<ALB-DNS>/api/products |
| /api/products/{id} | PUT | HTTP Proxy | http://<ALB-DNS>/api/products/{id} |
| /api/products/{id} | DELETE | HTTP Proxy | http://<ALB-DNS>/api/products/{id} |
| /api/cart | GET | Lambda Proxy | cleanmarket-procesar-carrito |
| /api/cart | POST | Lambda Proxy | cleanmarket-procesar-carrito |
| /api/cart/{productId} | DELETE | Lambda Proxy | cleanmarket-procesar-carrito |
| /api/orders | POST | Lambda Proxy | cleanmarket-crear-orden |

Habilitar CORS en todos los resources.
Deploy → Stage: `prod`
Anotar Invoke URL.

---

## Paso 12: Crear bucket S3 + subir frontend

1. Crear bucket: `cleanmarket-frontend-<ACCOUNT_ID>`
2. Habilitar Static Website Hosting (index: index.html)
3. Desmarcar Block Public Access
4. Agregar Bucket Policy (public read)
5. Actualizar `frontend/js/app.js` con API Gateway URL:
```javascript
const API_URL = "https://<API_ID>.execute-api.us-east-1.amazonaws.com/prod";
```
6. Subir archivos:
```bash
aws s3 sync ./frontend/ s3://cleanmarket-frontend-<ACCOUNT_ID>/
```

---

## Paso 13: Habilitar CloudWatch Container Insights

> **Nota sobre AWS Academy Learner Lab:** La habilitacion de CloudWatch Container Insights depende de los permisos disponibles en el entorno del laboratorio. Si al ejecutar los comandos de este paso se obtienen errores de permisos (AccessDenied o IAM), **omitir este paso y continuar con el Paso 14**. La funcionalidad de Container Insights no es bloqueante para el funcionamiento de la aplicacion — es un componente de observabilidad complementario. En caso de no poder habilitarlo, documentar en el informe que el servicio no esta disponible en el entorno de laboratorio y describir teoricamente como se configuraria en un ambiente productivo.

Container Insights proporciona metricas de CPU, memoria, red y estado de pods por cluster EKS.

### Opcion A: Habilitar via AWS CLI

```bash
# Habilitar logging del cluster
aws eks update-cluster-config \
  --name cleanmarket-cluster \
  --region us-east-1 \
  --logging '{"clusterLogging":[{"types":["api","audit","authenticator","controllerManager","scheduler"],"enabled":true}]}'
```

### Opcion B: Instalar CloudWatch Agent (FluentBit) en el cluster

1. Crear namespace para observabilidad:
```bash
kubectl create namespace amazon-cloudwatch
```

2. Instalar CloudWatch Observability Add-on via consola:
   - Ir a **EKS** → **cleanmarket-cluster** → **Add-ons** → **Get more add-ons**
   - Buscar: **Amazon CloudWatch Observability**
   - Instalar con configuracion por defecto

   O via CLI:
```bash
aws eks create-addon \
  --cluster-name cleanmarket-cluster \
  --addon-name amazon-cloudwatch-observability \
  --region us-east-1
```

3. Verificar que el agente esta corriendo:
```bash
kubectl get pods -n amazon-cloudwatch
# Debe mostrar pods de cloudwatch-agent y fluent-bit en Running
```

### Opcion C: Instalar manualmente con FluentBit (alternativa)

```bash
# Descargar y aplicar configuracion FluentBit para EKS
ClusterName=cleanmarket-cluster
RegionName=us-east-1
FluentBitHttpPort='2020'
FluentBitReadFromHead='Off'

kubectl apply -f https://raw.githubusercontent.com/aws-samples/amazon-cloudwatch-container-insights/latest/k8s-deployment-manifest-templates/deployment-mode/daemonSet/container-insights-monitoring/quickstart/cwagent-fluent-bit-quickstart.yaml
```

### Verificar en consola AWS

1. Ir a **CloudWatch** → **Container Insights** → **Performance monitoring**
2. Seleccionar cluster: `cleanmarket-cluster`
3. Verificar metricas disponibles:
   - **CPU Utilization** por pod
   - **Memory Utilization** por pod
   - **Network (bytes in/out)**
   - **Pod count** y estado
   - **Container restarts**

4. Configurar alarma (opcional):
   - **CloudWatch** → **Alarms** → **Create alarm**
   - Metrica: ContainerInsights → ClusterName → pod_cpu_utilization
   - Threshold: > 80% por 5 minutos
   - Accion: SNS notification

### Metricas clave para monitorear

| Metrica | Descripcion | Alerta sugerida |
|---------|-------------|-----------------|
| pod_cpu_utilization | % CPU por pod | > 80% por 5 min |
| pod_memory_utilization | % memoria por pod | > 80% del limite |
| pod_number_of_container_restarts | Reinicios de contenedores | > 3 en 10 min |
| node_cpu_utilization | % CPU por nodo | > 85% por 5 min |
| service_number_of_running_pods | Pods activos por servicio | < 2 (minimo deseado) |

---

## Paso 14: Validacion end-to-end

```bash
API="https://<API_ID>.execute-api.us-east-1.amazonaws.com/prod"

# CRUD Productos (via EKS)
curl $API/api/products
curl -X POST $API/api/products -H "Content-Type: application/json" \
  -d '{"nombre":"Esponja multiuso","descripcion":"Doble cara","precio":990,"stock":200,"categoria":"Limpieza"}'

# Carrito (via Lambda + DynamoDB)
curl -X POST $API/api/cart -H "Content-Type: application/json" \
  -d '{"userId":"user001","productId":"1","nombre":"Detergente","precio":6990,"cantidad":2}'
curl "$API/api/cart?userId=user001"

# Orden (via Lambda + SQS + MySQL)
curl -X POST $API/api/orders -H "Content-Type: application/json" \
  -d '{"userId":"user001"}'

# Frontend
# Abrir: http://cleanmarket-frontend-<ACCOUNT_ID>.s3-website-us-east-1.amazonaws.com
```

### Checklist final

- [ ] VPC Multi-AZ con 6 subredes
- [ ] Security Groups (SG-ALB, SG-EKS, SG-RDS, SG-Lambda)
- [ ] RDS MySQL Multi-AZ con tablas productos + ordenes
- [ ] DynamoDB tabla carrito-cleanmarket con TTL
- [ ] SQS cola ordenes-cleanmarket con DLQ
- [ ] VPC Endpoint Gateway DynamoDB
- [ ] EKS cluster con 4 pods Running
- [ ] ALB Ingress funcional
- [ ] HPA configurado
- [ ] 3 Lambdas funcionales
- [ ] API Gateway con 8 rutas desplegado
- [ ] S3 Static Website con frontend
- [ ] CRUD productos funcional (API GW → EKS → MySQL)
- [ ] Carrito funcional (API GW → Lambda → DynamoDB)
- [ ] Orden completa (API GW → Lambda → SQS → Lambda → MySQL)
- [ ] CloudWatch Container Insights activo (si el lab lo permite, sino omitir y documentar teoricamente)

---

2026 - Disenador: Ignacio A. Pastenet M.
