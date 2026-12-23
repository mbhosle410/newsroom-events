# Local infrastructure for kind

Single-replica Postgres, Redis, Kafka, Keycloak, Jaeger, Prometheus and Grafana,
good enough to run the platform on a laptop. Not for production: there, use managed
services (RDS, ElastiCache, MSK or Confluent Cloud) or the official operators
(CloudNativePG, Strimzi), with backups and replicas.
