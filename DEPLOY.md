# Deploying Home Alone to Railway via Terraform & GitHub Actions

This document describes the deployment pipeline for **Home Alone**, migrating to a Pull Request–based workflow where merging a PR to `main` automatically updates production.

---

## Pipeline Architecture

1. **App Source Code & CI (`.github/workflows/ci.yml`)**
   - Runs on every PR and push to `main`.
   - Executes unit tests (`npm test`), validates dataset files against the JSON schema (`npm run validate`), builds the production Docker image, and smoke-tests the health check endpoint.
   - **Railway Integration:** The Railway service uses `source.github` with `check_suites = true`. This means Railway automatically triggers a deployment on every push to `main`, but **gates it on this CI workflow passing**.

2. **Infrastructure IaC (`terraform/` & `.github/workflows/terraform.yml`)**
   - Managed via the community Terraform provider `lachieh/railway`.
   - State is stored in **HCP Terraform** (remote cloud backend).
   - Runs only when files under `terraform/` change:
     - On **Pull Request**: Runs `terraform plan` and posts the plan as a comment on the PR.
     - On **Merge to `main`**: Runs `terraform apply` automatically.

---

## Human Execution Task List

To finish wiring up the deployment pipeline, perform the following steps in your accounts and repositories:

### 1. HCP Terraform Setup (State Backend)
1. Log in to [HCP Terraform](https://app.terraform.io/).
2. Create an Organization (e.g., `your-org-name`).
3. Create a Workspace named `home-alone-production` (configured for API-driven or version-controlled workflow; API-driven is ideal since GitHub Actions drives it). *(This is the HCP Terraform remote-state workspace; it is separate from any Railway workspace.)*
4. In that workspace, add the variables the remote apply needs (applies run in HCP Terraform, so credentials must be set here, not in the GitHub Actions job env):
   - Environment variable: `RAILWAY_TOKEN` (sensitive) — your Railway account token (created with "No workspace" selected).
   - Terraform variable: `admin_users_json` (sensitive) — the exact JSON contents of `users.json` from step 3.
5. Generate a User or Team API Token for HCP Terraform.

### 2. Railway Setup (Platform Account)
1. Log in to [Railway](https://railway.app/).
2. Generate an Account Token (`RAILWAY_TOKEN`).
   *(Note: Your account is on the Hobby plan and has no workspaces, so create the token with "No workspace" selected. The `railway_project` resource requires an account token, not a project-scoped token.)*
3. **Create the project in the Railway dashboard** (required on Hobby: there are no workspaces, so the provider cannot create the project — Railway's `projectCreate` mutation requires a `workspaceId`).
   - Create a project named `home-alone` with description `Home Alone grocery cost map (managed by Terraform)` and a default environment named `production` (match the `railway_project.app` arguments in `terraform/main.tf` so the import produces no drift).
   - Note the project ID (shown in the project URL, e.g. `proj-xxxx`).
4. **Import the project into Terraform state** (the `terraform import` command runs locally, so set the provider credentials in your local shell first: `RAILWAY_TOKEN` from the account token, and `TF_VAR_admin_users_json` from the `ADMIN_USERS_JSON` secret value (or the `users.json` content, see section 3); also make sure the HCP Terraform CLI is initialized with `TF_CLOUD_ORGANIZATION` set).
   ```bash
   cd terraform
   terraform init -input=false
   terraform import 'railway_project.app' '<project_id>'
   ```
   This populates the project in state (id, workspace_id, default_environment_id). After that, plan/apply (which run remotely) create the volume and service in the project's default environment.

### 3. Generate Production Admin Credentials
Run the authentication script locally to generate the credentials JSON for production:
```bash
python3 generate_auth.py -u admin -o users.json
```
(Enter your secure production admin password when prompted).
This outputs `users.json`. **Do not commit this file** (it is gitignored). Instead, extract its raw string content for the HCP Terraform workspace variable (step 4) and, if running Terraform locally, for the GitHub secret in the next step.

### 4. Configure GitHub Repository Secrets and Variables
In your GitHub repository (`Killfile/home-alone`), go to **Settings > Secrets and variables > Actions**, and configure:

* **Repository Variables (`Variables` tab):**
  * `TF_CLOUD_ORGANIZATION`: Your HCP Terraform organization name.

* **Repository Secrets (`Secrets` tab):**
  * `TF_API_TOKEN`: Your HCP Terraform API token.
  * `RAILWAY_TOKEN`: Your Railway account token (only used if running Terraform locally; the remote apply gets it from the HCP workspace environment variable in step 4).
  * `ADMIN_USERS_JSON`: The exact JSON contents of `users.json` generated in step 3 (only used if running Terraform locally; the remote apply gets it from the HCP workspace Terraform variable in step 4).

  *(Note: because the Terraform apply runs remotely in HCP Terraform, the `RAILWAY_TOKEN` and `ADMIN_USERS_JSON` GitHub secrets are not used by the remote run — set them as the HCP workspace variables described in step 4.)*

### 5. GitHub Actions Permissions
Ensure your repository's GitHub Actions permissions allow PR comments and workflow triggers:
* Go to **Settings > Actions > General > Workflow permissions**.
* Select **Read and write permissions** (required for posting Terraform plans on PRs).

### 6. First Apply & Domain Binding
1. Create a branch, make a trivial change or add `terraform/`, and open a Pull Request to `main`.
2. Verify that the **CI** workflow passes and the **Terraform Plan** bot comments on your PR.
3. Merge the PR into `main`.
4. Watch the **Terraform Apply** action provision the Railway Project, Volume (`app-data`), and Service (`web`).
5. Go to the [Railway Dashboard](https://railway.app/), open your `home-alone` project > `web` service > **Settings** > **Networking**, and click **Generate Domain** to assign a public URL (`*.up.railway.app`) to the app.
6. Visit your live app URL and test logging into `/admin` with your production credentials!
