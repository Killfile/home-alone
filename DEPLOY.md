# Deploying Home Alone to Railway via Terraform & GitHub Actions

This document describes the deployment pipeline for **Home Alone**, migrating to a Pull Request–based workflow where merging a PR to `main` automatically updates production.

---

## Pipeline Architecture

1. **App Source Code & CI (`.github/workflows/ci.yml`)**
   - Runs on every PR and push to `main`.
   - Executes unit tests with coverage (`npm run test:coverage`; c8 writes `coverage/lcov.info` plus an HTML report), validates dataset files against the JSON schema (`npm run validate`), builds the production Docker image, and smoke-tests the health check endpoint.
   - The coverage report is uploaded as a workflow artifact (`code-coverage`) and, on PRs, summarized in a "Code coverage" comment on the PR.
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
4. Generate a User or Team API Token for HCP Terraform.

### 2. Railway Setup (Platform Account)
1. Log in to [Railway](https://railway.app/).
2. Generate an Account Token (`RAILWAY_TOKEN`).
   *(Note: Your account is on the Hobby plan and has no workspaces, so create the token with "No workspace" selected. The `railway_project` resource requires an account token, not a project-scoped token.)*

### 3. Generate Production Admin Credentials
Run the authentication script locally to generate the credentials JSON for production:
```bash
python3 generate_auth.py -u admin -o users.json
```
(Enter your secure production admin password when prompted).
This outputs `users.json`. **Do not commit this file** (it is gitignored). Instead, extract its raw string content for the GitHub secret in the next step.

### 4. Configure GitHub Repository Secrets and Variables
In your GitHub repository (`Killfile/home-alone`), go to **Settings > Secrets and variables > Actions**, and configure:

* **Repository Variables (`Variables` tab):**
  * `TF_CLOUD_ORGANIZATION`: Your HCP Terraform organization name.

* **Repository Secrets (`Secrets` tab):**
  * `TF_API_TOKEN`: Your HCP Terraform API token.
  * `RAILWAY_TOKEN`: Your Railway account token (created with "No workspace" selected).
  * `ADMIN_USERS_JSON`: The exact JSON contents of `users.json` generated in step 3 (e.g. `{"username":"admin","password_hash":"pbkdf2_sha256$..."}`).
  * `AWS_ACCESS_KEY_ID`: Access key ID of the AWS credentials for the account that owns the `cleaner.codes` Route53 zone (the same default-profile credentials used locally).
  * `AWS_SECRET_ACCESS_KEY`: Secret access key for the same AWS credentials.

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
