terraform {
  required_version = ">= 1.7.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
  }

  # Uncomment and configure after creating the state bucket & DynamoDB lock table
  # (see docs/runbooks/first-deploy.md).
  # backend "s3" {
  #   bucket         = "eigen-estate-tfstate-ap-south-1"
  #   key            = "eigen-estate/terraform.tfstate"
  #   region         = "ap-south-1"
  #   dynamodb_table = "eigen-estate-tflock"
  #   encrypt        = true
  # }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "EigenEstate"
      Environment = var.environment
      ManagedBy   = "Terraform"
    }
  }
}

provider "aws" {
  alias  = "hyderabad"
  region = "ap-south-2"

  default_tags {
    tags = {
      Project     = "EigenEstate"
      Environment = var.environment
      ManagedBy   = "Terraform"
    }
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = "EigenEstate"
      Environment = var.environment
      ManagedBy   = "Terraform"
    }
  }
}
