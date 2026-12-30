# DNS for home-alone.cleaner.codes: a CNAME to the Railway service domain.
# Credentials for the AWS provider come from the standard AWS_ACCESS_KEY_ID
# and AWS_SECRET_ACCESS_KEY environment variables (injected by the GitHub
# Actions workflow from repository secrets).

provider "aws" {
  region = "us-east-1"
}

# The cleaner.codes zone already exists in Route53 (created outside this
# configuration); look it up so the record is created in the right zone.
data "aws_route53_zone" "cleaner" {
  name         = "cleaner.codes"
  private_zone = false
}

resource "aws_route53_record" "home_alone" {
  zone_id = data.aws_route53_zone.cleaner.zone_id
  name    = "home-alone.cleaner.codes"
  type    = "CNAME"
  ttl     = 300
  records = ["web-production-d7da693f.up.railway.app"]
}

output "custom_domain_url" {
  value       = "https://home-alone.cleaner.codes"
  description = "Public URL for Home Alone"
}
