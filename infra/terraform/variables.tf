variable "environment" {
  type        = string
  description = "Deployment environment (staging or production)."
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "aws_region" {
  type    = string
  default = "ap-south-1"
}

variable "app_domain" {
  type        = string
  description = "Base domain for this environment (e.g. staging.eigenestate.in or app.eigenestate.in)."
}

variable "create_route53_records" {
  type    = bool
  default = false
}

variable "route53_zone_id" {
  type    = string
  default = ""
}

variable "github_repo" {
  type        = string
  default     = "badal484/EigenEstate"
  description = "GitHub repository allowed to assume the OIDC deploy role."
}

variable "alert_email" {
  type        = string
  description = "Email address for billing and operational alarms."
}

variable "monthly_budget_usd" {
  type    = number
  default = 150
}

variable "rds_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "rds_allocated_storage_gb" {
  type    = number
  default = 20
}

variable "rds_multi_az" {
  type    = bool
  default = false
}

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "api_min_count" {
  type    = number
  default = 1
}

variable "api_max_count" {
  type    = number
  default = 4
}

variable "worker_cpu" {
  type    = number
  default = 512
}

variable "worker_memory" {
  type    = number
  default = 1024
}

variable "voice_cpu" {
  type    = number
  default = 512
}

variable "voice_memory" {
  type    = number
  default = 1024
}

variable "image_tag" {
  type    = string
  default = "latest"
}
