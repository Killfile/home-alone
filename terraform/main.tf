terraform {
  required_version = ">= 1.11"

  required_providers {
    railway = {
      source  = "lachieh/railway"
      version = "~> 0.1.0"
    }
  }

  cloud {
    # Organization is supplied via TF_CLOUD_ORGANIZATION or backend-config
    workspaces {
      name = "home-alone-production"
    }
  }
}

# The provider reads its credential from RAILWAY_TOKEN (an account or
# workspace token). This account is on the Hobby plan and has no workspaces,
# so use an account token created with "No workspace" selected.
provider "railway" {}

variable "admin_users_json" {
  type        = string
  sensitive   = true
  description = "JSON string of admin credentials (username and PBKDF2 password hash) for production auth"
}

variable "region" {
  type        = string
  default     = "us-west2"
  description = "Railway region for the service and its volume (must match; a volume only mounts in its own region)"
}

# NOTE: on accounts with no workspaces (the Hobby plan), the provider cannot
# create this project: Railway's projectCreate requires a workspaceId.
# Create the project in the Railway dashboard (name "home-alone",
# description below, default environment "production") and import it:
#   terraform import railway_project.app <project_id>
resource "railway_project" "app" {
  name                     = "home-alone"
  description              = "Home Alone grocery cost map (managed by Terraform)"
  default_environment_name = "production"
  # PRs deploy through GitHub + Railway's check_suites gate on main, not
  # through per-PR Railway environments.
  pr_deploys = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "railway_volume" "data" {
  environment_id = railway_project.app.default_environment_id
  name           = "app-data"
  region         = var.region
  size_mb        = 1000

  lifecycle {
    # Holds the live dataset (admin uploads). Destroying it deletes the data.
    prevent_destroy = true
  }
}

resource "railway_service" "web" {
  environment_id = railway_project.app.default_environment_id
  name           = "web"

  source = {
    github = {
      repo         = "Killfile/home-alone"
      branch       = "main"
      check_suites = true
    }
  }

  build = {
    builder         = "DOCKERFILE"
    dockerfile_path = "Dockerfile"
  }

  deploy = {
    healthcheck_path    = "/api/health"
    healthcheck_timeout = 30
    draining_seconds    = 0
  }

  replicas = {
    (var.region) = 1
  }

  # NOTE: no service_domains/custom_domains on purpose. The provider leaves
  # unlisted domains attached, so the Railway-generated domain created in the
  # dashboard after first apply persists across applies. Do NOT set
  # wait_for_deployment either: Railway waits for this very check suite
  # (check_suites) before deploying, so an apply waiting on the deployment
  # it triggered could deadlock until timeout.

  variables = {
    NODE_ENV = "production"
  }

  # Write-only secret (Terraform >= 1.11): sent to Railway, never stored in
  # state. If you rotate the admin password, bump the version below to force
  # the new value to be resent on the next apply.
  secret_variables         = { AUTH_USERS_JSON = var.admin_users_json }
  secret_variables_version = "1"

  volume_mounts = {
    "/app/data" = railway_volume.data.name
  }
}

output "project_id" {
  value = railway_project.app.id
}

output "environment_id" {
  value = railway_project.app.default_environment_id
}
