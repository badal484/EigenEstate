# Marketing website (apps/site) static hosting on S3 + CloudFront.
# Root domain (e.g. eigenestate.com and www.eigenestate.com) serves the Astro static site;
# the product web app lives at app.<domain>.

variable "site_domain" {
  type        = string
  description = "Root marketing domain (e.g. eigenestate.com)"
  default     = "eigenestate.com"
}

variable "site_environment" {
  type        = string
  description = "Deployment environment name (staging or production)"
  default     = "staging"
}

variable "site_acm_certificate_arn" {
  type        = string
  description = "ACM certificate ARN in us-east-1 covering site_domain and www.site_domain"
  default     = ""
}

resource "aws_s3_bucket" "marketing_site" {
  bucket = "eigen-${var.site_environment}-marketing-site"
}

resource "aws_s3_bucket_public_access_block" "marketing_site" {
  bucket                  = aws_s3_bucket.marketing_site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "marketing_site" {
  name                              = "eigen-${var.site_environment}-site-oac"
  description                       = "OAC for Eigen Estate marketing site S3 bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "marketing_site_rewrite" {
  name    = "eigen-${var.site_environment}-site-rewrite"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-EOF
    function handler(event) {
      var request = event.request;
      var uri = request.uri;
      if (uri.endsWith('/')) {
        request.uri += 'index.html';
      } else if (!uri.includes('.')) {
        request.uri += '/index.html';
      }
      return request;
    }
  EOF
}

resource "aws_cloudfront_distribution" "marketing_site" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  price_class         = "PriceClass_200" # Includes India edge locations (Mumbai, Chennai, Delhi, Hyderabad)
  aliases             = var.site_acm_certificate_arn != "" ? [var.site_domain, "www.${var.site_domain}"] : []

  origin {
    domain_name              = aws_s3_bucket.marketing_site.bucket_regional_domain_name
    origin_id                = "s3-marketing-site"
    origin_access_control_id = aws_cloudfront_origin_access_control.marketing_site.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-marketing-site"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true

    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
    }

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.marketing_site_rewrite.arn
    }
  }

  custom_error_response {
    error_code            = 404
    response_code         = 404
    response_page_path    = "/404.html"
    error_caching_min_ttl = 60
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn            = var.site_acm_certificate_arn != "" ? var.site_acm_certificate_arn : null
    cloudfront_default_certificate = var.site_acm_certificate_arn == ""
    ssl_support_method             = var.site_acm_certificate_arn != "" ? "sni-only" : null
    minimum_protocol_version       = var.site_acm_certificate_arn != "" ? "TLSv1.2_2021" : "TLSv1"
  }
}

resource "aws_s3_bucket_policy" "marketing_site" {
  bucket = aws_s3_bucket.marketing_site.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowCloudFrontServicePrincipalReadOnly"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.marketing_site.arn}/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.marketing_site.arn
          }
        }
      }
    ]
  })
}

output "marketing_site_bucket" {
  value = aws_s3_bucket.marketing_site.bucket
}

output "marketing_site_cloudfront_domain" {
  value = aws_cloudfront_distribution.marketing_site.domain_name
}
