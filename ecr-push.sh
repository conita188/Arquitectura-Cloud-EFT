#!/bin/bash
# ============================================
# CleanMarket - Build y Push imagenes a ECR
# EFT - Arquitectura Cloud ARY1102
# ============================================

REGION="us-east-1"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)

echo "=== Account ID: $ACCOUNT_ID ==="
echo "=== Region: $REGION ==="

# Login en ECR
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com

# Crear repositorios ECR
REPOS=("cleanmarket-get-products" "cleanmarket-create-product" "cleanmarket-update-product" "cleanmarket-delete-product")
for REPO in "${REPOS[@]}"; do
    aws ecr create-repository --repository-name $REPO --region $REGION 2>/dev/null || echo "Repo $REPO ya existe"
done

# Build imagenes ARM64
docker build --platform linux/arm64 -t cleanmarket-get-products ./microserviciosEKSBackend/get-products
docker build --platform linux/arm64 -t cleanmarket-create-product ./microserviciosEKSBackend/create-product
docker build --platform linux/arm64 -t cleanmarket-update-product ./microserviciosEKSBackend/update-product
docker build --platform linux/arm64 -t cleanmarket-delete-product ./microserviciosEKSBackend/delete-product

# Tag + Push
for REPO in "${REPOS[@]}"; do
    docker tag $REPO $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/$REPO:latest
    docker push $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/$REPO:latest
done

echo "=== Push completado ==="
echo "=== Actualizar manifiestos K8s con ACCOUNT_ID: $ACCOUNT_ID ==="

# 2026 - Disenador asignatura: Ignacio A. Pastenet M.
