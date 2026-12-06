#!/usr/bin/env bash
set -euo pipefail

# One-command ECS rollback to the previous task definition revision.
# Usage: ./scripts/rollback-ecs.sh <staging|production>

ENV_NAME="${1:?Usage: rollback-ecs.sh <staging|production>}"
CLUSTER="eigen-${ENV_NAME}-cluster"

for SVC in api worker voice-agent; do
  SERVICE="eigen-${ENV_NAME}-${SVC}"
  CURRENT_TD=$(aws ecs describe-services --cluster "$CLUSTER" --services "$SERVICE" --query 'services[0].taskDefinition' --output text)
  FAMILY=$(echo "$CURRENT_TD" | sed 's/:[0-9]*$//')
  REV=$(echo "$CURRENT_TD" | awk -F: '{print $NF}')
  if [ "$REV" -le 1 ]; then
    echo "No previous revision for $SERVICE ($CURRENT_TD)"
    continue
  fi
  PREV_TD="${FAMILY}:$((REV - 1))"
  echo "Rolling back $SERVICE: $CURRENT_TD -> $PREV_TD"
  aws ecs update-service --cluster "$CLUSTER" --service "$SERVICE" --task-definition "$PREV_TD" >/dev/null
done

aws ecs wait services-stable --cluster "$CLUSTER" --services "eigen-${ENV_NAME}-api" "eigen-${ENV_NAME}-worker" "eigen-${ENV_NAME}-voice-agent"
echo "Rollback complete for $ENV_NAME."
