output "api_url" {
  value = "https://api.${var.app_domain}"
}

output "web_url" {
  value = "https://${var.app_domain}"
}

output "cloudfront_domain" {
  value = aws_cloudfront_distribution.web.domain_name
}

output "alb_dns_name" {
  value = aws_lb.api.dns_name
}

output "kms_master_key_arn" {
  value = aws_kms_key.master.arn
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}
