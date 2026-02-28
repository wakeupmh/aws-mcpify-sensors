# GitHub Actions OIDC Setup

The workflow uses OIDC (no long-lived AWS keys stored in GitHub secrets). You need to create one IAM role and two GitHub secrets/variables.

## 1. Create the OIDC Identity Provider (once per AWS account)

```bash
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com \
  --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1
```

## 2. Create the IAM Deploy Role

Replace `YOUR_GITHUB_ORG_OR_USER` and `YOUR_REPO_NAME`:

```bash
cat > trust-policy.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com"
        },
        "StringLike": {
          "token.actions.githubusercontent.com:sub": "repo:YOUR_GITHUB_ORG_OR_USER/YOUR_REPO_NAME:*"
        }
      }
    }
  ]
}
EOF

aws iam create-role \
  --role-name sensors-github-deploy \
  --assume-role-policy-document file://trust-policy.json

aws iam attach-role-policy \
  --role-name sensors-github-deploy \
  --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
```

> **Note:** `AdministratorAccess` is broad. For production, scope it down to the specific CDK actions (CloudFormation, Lambda, IAM, IoT, Cognito, SecretsManager, BedrockAgentCore).

## 3. Add GitHub Secrets and Variables

Go to your repo → **Settings → Secrets and variables → Actions**:

**Secrets** (encrypted):
| Name | Value |
|------|-------|
| `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::123456789012:role/sensors-github-deploy` |
| `AWS_ACCOUNT_ID` | `123456789012` |

**Variables** (plaintext):
| Name | Value |
|------|-------|
| `AWS_REGION` | `us-east-1` (or your region) |

## 4. Bootstrap CDK (once per account/region)

If not already done, bootstrap CDK in your account:

```bash
npx cdk bootstrap aws://ACCOUNT_ID/us-east-1
```

The bootstrap stack creates an S3 bucket and ECR repo that CDK uses during deploy.

## 5. Trigger a Deploy

Push to `main` or go to **Actions → Deploy → Run workflow** to trigger manually.

The workflow:
1. Runs `npm test` — blocks deploy if any test fails
2. Assumes the OIDC role
3. Runs `cdk deploy --all --require-approval never`
