# Security Policy

MaximeFX Trading Systems takes the security of our storefront, licensing cryptography, payment integrations, and member data seriously. This policy explains what is supported, how to report a vulnerability privately, and what response timelines to expect.

## Supported Versions

Security updates are applied directly to the live production platform and the latest published desktop/MT4 installer builds. Older downloaded builds are not patched retroactively; members should download current installers from the Member Dashboard.

| Component | Supported |
| --- | --- |
| MaximeFX Production Web Platform & API (`netlify/functions/api`, `server/app.ts`) | Yes |
| Latest Published Desktop Suite & MT4 Indicators | Yes |
| Previous Desktop / MT4 Installer Builds | No — upgrade via Member Dashboard |
| Unofficial or Modified Binaries | No |

## Reporting a Vulnerability

**Do not open a public issue or share exploit details in public channels.**

Please report suspected security vulnerabilities privately using either:

1. **Email**: `security@maximefx.com` (or `maxblanc4577@gmail.com` for urgent owner escalation)
2. **In-App Support Queue**: Sign in to the Member Dashboard, open **Support**, and prefix your subject with `[SECURITY]`

Please include in your report:

- The affected endpoint, page URL, or installer version
- Clear step-by-step reproduction instructions or a minimal proof of concept
- The potential security impact (for example, unauthorized access, payment bypass, or data exposure)
- Any suggested remediation, if known

## Response SLA & Remediation Timelines

We aim to follow these targets on every good-faith report:

| Stage / Severity | Target Timeline |
| --- | --- |
| Acknowledgement of receipt | Within 24–48 business hours |
| Initial triage & severity assessment | Within 5 business days |
| Critical (auth bypass, payment/license forgery, RCE, PII leak) | Patch or mitigation within 48 hours |
| High (privilege escalation, webhook spoofing, stored XSS) | Patch or mitigation within 7 days |
| Medium (limited exposure, CSRF/header gaps, logic flaws) | Patch within 30 days |
| Low / hardening suggestions | Scheduled for next regular release |

We will keep you updated at least every 7 days while an accepted vulnerability is under active remediation and notify you once a fix is deployed.

## Scope

### In Scope
- Storefront web application and client-side routes (`/`, `/privacy`, `/terms`, `/refunds`, `/risk-disclosure`, `/admin`, `/login`, `/register`)
- Backend API routes under `/api/*` (checkout, licensing, HWID reset, webhooks, admin console)
- HMAC-SHA256 license key verification and signature checks
- Webhook signature verification (Whop, Stripe, Plaid)
- Firebase Authentication gating and Firestore Security Rules (`firestore.rules`)

### Out of Scope
- Denial-of-service (DoS/DDoS), volumetric traffic flooding, or automated spam submissions
- Social engineering, phishing, or physical attacks against staff or members
- Vulnerabilities exclusively inside third-party providers (Whop, Stripe, Plaid, Firebase, Netlify) — report those directly to the vendor
- Theoretical issues with no demonstrable security impact or requiring compromised user devices/credentials
- Scanning that degrades production performance or accesses/modifies another customer's data

## Security Controls

MaximeFX enforces defense-in-depth protections across the stack:

- **Server-Side Secrets Only**: Payment API keys, webhook secrets, license signing secrets, and Plaid credentials live exclusively in server environment variables and are never exposed to client bundles.
- **Cryptographic License Keys**: Issued license keys are signed server-side using HMAC-SHA256 and verified via constant-time signature checks inside the Admin Console verifier and API routes.
- **Webhook Authenticity**: Incoming Whop, Stripe, and Plaid webhooks are validated against raw request bytes prior to fulfillment or refund processing, with idempotency tracking.
- **Sensitive Token Protection**: Plaid access tokens are encrypted at rest with AES-256-GCM before storage.
- **Access Control & Rules**: Firestore data access is restricted by schema-validated security rules (`firestore.rules`), and admin API endpoints require authenticated admin sessions or verified admin ID tokens.
- **Safe Security Headers**: Strict `X-Content-Type-Options`, `Referrer-Policy`, and `Cross-Origin-Opener-Policy` headers are served via `netlify.toml` and Express middleware.

## Coordinated Disclosure & Safe Harbor

If you conduct security research in good faith following this policy—avoiding data destruction, service disruption, and access to other users' private records—we will not pursue legal action for your research and will gladly credit you once a fix is live (if you wish to be credited). Please give us a reasonable window to deploy a fix before publishing technical details.
