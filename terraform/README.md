# Terraform & Railway Deployment Pipeline

This directory contains the Infrastructure as Code (IaC) configuration for deploying **Home Alone** to Railway using Terraform and HCP Terraform, driven by GitHub Actions.

---

## What is already done
- **Terraform Configuration (`terraform/main.tf`):**
  - Manages `railway_project`, `railway_volume` (`app-data`, 1GB, `us-west2`, `prevent_destroy`), and `railway_service` (`web` service built from Dockerfile).
  - Uses `source.github` with `check_suites = true` so Railway deploys on pushes to `main`, gated on passing CI (`.github/workflows/ci.yml`).
  - Secret variable `AUTH_USERS_JSON` passes production admin credentials as a write-only secret (Terraform >= 1.11 syntax), which `src/auth.js` loads at runtime.
  - Deliberately omits `service_domains` (so a domain generated in the Railway dashboard persists across applies) and `wait_for_deployment` (avoids deadlock with Railway's `check_suites` gate).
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
   - In that workspace, add the variables the remote apply needs (applies run in HCP Terraform, so credentials must be set here, not in the GitHub Actions job env):
     - Environment variable: `RAILWAY_TOKEN` (sensitive) — your Railway account token (created with "No workspace" selected).
     - Terraform variable: `admin_users_json` (sensitive) — the exact JSON contents of `users.json` from step 3.
   - Generate an HCP Terraform API Token.

2. **Railway Setup:**
   - Generate a Railway **Account Token** (`RAILWAY_TOKEN`). *Note: Your account is on the Hobby plan and has no workspaces — create the token with "No workspace" selected. Do not use a project-scoped token, as `railway_project` requires account permissions.*
   - **Create the project in the Railway dashboard** (required on Hobby: there are no workspaces, so the provider cannot create the project — Railway's `projectCreate` requires a `workspaceId`). Create a project named `home-alone` with description `Home Alone grocery cost map (managed by Terraform)` and a default environment named `production` (match the `railway_project.app` arguments in `main.tf`). Note the project ID.
   - **Import the project into Terraform state** (the `terraform import` command runs locally, so export `RAILWAY_TOKEN` and `TF_VAR_admin_users_json` in your local shell first; init the HCP Terraform CLI with `TF_CLOUD_ORGANIZATION` set):
     ```bash
     cd terraform
     terraform init -input=false
     terraform import 'railway_project.app' '<project_id>'
     ```
   - Install/authorize the Railway GitHub App on the `Killfile/home-alone` repository so `source.github` and `check_suites` can hook into GitHub.

3. **Production Credentials:**
   - Run `python3 generate_auth.py -u admin` locally to generate `users.json`.
   - Keep the raw JSON content ready for the HCP Terraform workspace variable (step 1) and, if running Terraform locally, for the GitHub secret.

4. **GitHub Repository Settings (Settings > Secrets and variables > Actions):**
   - **Variables:** `TF_CLOUD_ORGANIZATION` (your HCP org name)
   - **Secrets:**
     - `TF_API_TOKEN` (HCP Terraform token)
     - `RAILWAY_TOKEN` (Railway account token; only used if running Terraform locally — the remote apply gets it from the HCP workspace environment variable in step 1)
     - `ADMIN_USERS_JSON` (JSON contents from step 3; only used if running Terraform locally — the remote apply gets it from the HCP workspace Terraform variable in step 1)

   *(Note: because the Terraform apply runs remotely in HCP Terraform, the `RAILWAY_TOKEN` and `ADMIN_USERS_JSON` GitHub secrets are not used by the remote run — set them as the HCP workspace variables described in step 1.)*
   - **Workflow Permissions:** Ensure *Read and write permissions* are enabled under Settings > Actions > General.

5. **First Deployment Verification:**
   - Push/merge changes to trigger the pipeline.
   - In the Railway Dashboard (`home-alone` project > `web` service > Settings > Networking), click **Generate Domain** to provision a public URL (`*.up.railway.app`).
   - Visit `/admin` and log in with your production credentials.
