# Terraform & Railway Deployment Pipeline

This directory contains the Infrastructure as Code (IaC) configuration for deploying **Home Alone** to Railway using Terraform and HCP Terraform, driven by GitHub Actions.

---

## What is already done
- **Terraform Configuration (`terraform/main.tf`):**
  - Manages `railway_project`, `railway_volume` (`app-data`, 1GB, `us-west2`, `prevent_destroy`), and `railway_service` (`web` service built from Dockerfile).
  - Uses `source.github` with `check_suites = true` so Railway deploys on pushes to `main`, gated on passing CI (`.github/workflows/ci.yml`).
  - Secret variable `AUTH_USERS_JSON` passes production admin credentials as a write-only secret (Terraform >= 1.11 syntax), which `src/auth.js` loads at runtime.
  - Deliberately omits `service_domains` (so a domain generated in the Railway dashboard persists across applies) and `wait_for_deployment` (avoids deadlock with Railway's `check_suites` gate).
- **`terraform/dns.tf`:**
  - Creates the `home-alone.cleaner.codes` CNAME in the `cleaner.codes` Route53 zone, pointing at the Railway service domain `web-production-d7da693f.up.railway.app`.
- **Workflows (`.github/workflows/`):**
  - `ci.yml`: Runs tests, dataset validation, Docker build, and container smoke test on every PR/push to `main`.
  - `terraform.yml`: Path-filtered to `terraform/**`. Runs `terraform plan` on PRs (posting the plan as a comment) and `terraform apply` on pushes to `main`.
- **Documentation:** `DEPLOY.md` in the repo root outlines the human execution checklist.

---

## Remaining Work (Human Execution Checklist)

An agent or developer resuming this task needs the following human-actionable wiring completed before Terraform plans/applies can succeed:

1. **HCP Terraform Setup:**
   - Create an HCP Terraform organization.
   - Create a workspace named `home-alone-production`. *(This is the HCP Terraform remote-state workspace; it is separate from any Railway workspace.)*
   - Generate an HCP Terraform API Token.

2. **Railway Setup:**
   - Generate a Railway **Account Token** (`RAILWAY_TOKEN`). *Note: Your account is on the Hobby plan and has no workspaces — create the token with "No workspace" selected. Do not use a project-scoped token, as `railway_project` requires account permissions.*
   - Install/authorize the Railway GitHub App on the `Killfile/home-alone` repository so `source.github` and `check_suites` can hook into GitHub.

3. **Production Credentials:**
   - Run `python3 generate_auth.py -u admin` locally to generate `users.json`.
   - Keep the raw JSON content ready for the GitHub secret.

4. **GitHub Repository Settings (Settings > Secrets and variables > Actions):**
   - **Variables:** `TF_CLOUD_ORGANIZATION` (your HCP org name)
   - **Secrets:**
     - `TF_API_TOKEN` (HCP Terraform token)
     - `RAILWAY_TOKEN` (Railway account token, created with "No workspace" selected)
     - `ADMIN_USERS_JSON` (JSON contents from step 3)
     - `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (AWS credentials for the account owning the `cleaner.codes` Route53 zone)
   - **Workflow Permissions:** Ensure *Read and write permissions* are enabled under Settings > Actions > General.

5. **First Deployment Verification:**
   - Push/merge changes to trigger the pipeline.
   - In the Railway Dashboard (`home-alone` project > `web` service > Settings > Networking), click **Generate Domain** to provision a public URL (`*.up.railway.app`).
   - Visit `/admin` and log in with your production credentials.
