# DNS for home-alone.cleaner.codes: CNAME and verification TXT record for Railway.

provider "aws" {
  region = "us-east-1"
}

# The cleaner.codes zone already exists in Route53; look it up so records
# are created in the right zone.
data "aws_route53_zone" "cleaner" {
  name         = "cleaner.codes"
  private_zone = false
}

resource "aws_route53_record" "home_alone_cname" {
  zone_id = data.aws_route53_zone.cleaner.zone_id
  name    = "home-alone.cleaner.codes"
  type    = "CNAME"
  ttl     = 300
  records = ["u6zugosp.up.railway.app"]
}

resource "aws_route53_record" "home_alone_txt" {
  zone_id = data.aws_route53_zone.cleaner.zone_id
  name    = "_railway-verify.home-alone.cleaner.codes"
  type    = "TXT"
  ttl     = 300
  records = ["railway-verify=22a3f1b12fee85d8d1de347c2d9390cb0b3edab5a3efb979c212282d727371b5"]
}

output "custom_domain_url" {
  value       = "https://home-alone.cleaner.codes"
  description = "Public URL for Home Alone"
}
