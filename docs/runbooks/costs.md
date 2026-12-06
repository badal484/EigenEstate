# Monthly Cost Estimate — AWS Mumbai (`ap-south-1`)

Estimated monthly AWS cost for a small start (staging + production) in Mumbai (`ap-south-1`) with backup replication to Hyderabad (`ap-south-2`). Actual bills vary with call minutes, document volume, and traffic.

| Component | Staging | Production | Est. Monthly (USD) |
| --- | --- | --- | --- |
| VPC NAT Gateway (1/env) | 1 | 1 | ~$70 |
| ECS Fargate (`api`, `worker`, `voice-agent`, `clamav`) | 0.25–0.5 vCPU | 0.5–1 vCPU | ~$65 |
| RDS PostgreSQL 16 (`db.t4g.micro` single / `db.t4g.small` Multi-AZ) | Single-AZ | Multi-AZ | ~$65 |
| Application Load Balancer + WAFv2 | 1 | 1 | ~$50 |
| S3 (docs, recordings, exports, backups + `ap-south-2` DR) | Low | ~50 GB | ~$8 |
| CloudFront + ACM | Included | Included | ~$5 |
| KMS (2 keys/env) + Secrets Manager | 2 keys | 2 keys | ~$6 |
| CloudWatch Logs (180-day CERT-In retention) | Low | ~10 GB/mo | ~$10 |
| Amazon SES (`ap-south-1`) | Test | ~10k emails | ~$1 |
| **Total AWS Infrastructure** | **~$75/mo** | **~$205/mo** | **~$280/mo** (~₹23,500/mo) |

> **Third-party usage-based providers (billed separately):** Anthropic Claude, Sarvam AI (STT/TTS/Doc AI), Voyage AI, Plivo telephony, LiveKit Cloud, Meta WhatsApp Business API, Razorpay transaction fees.
