# WORK LINK INTERNATIONAL PVT. LTD.
## Google AI Studio Build Pack

This package contains the project brief and starter security files for building the
**Employee Collection & Client Document Management Portal** in Google AI Studio Build mode.

### Package contents

- `AI_STUDIO_MASTER_PROMPT.md` — copy this into Google AI Studio Build mode.
- `APP_SPECIFICATION.md` — detailed features, pages, roles and workflows.
- `DATA_MODEL.md` — Firestore collection structure and field definitions.
- `SECURITY_REQUIREMENTS.md` — mandatory security design and deployment checklist.
- `firestore.rules` — restrictive starter Firestore Security Rules.
- `storage.rules` — private Firebase Storage rules for uploaded documents.
- `TEST_CHECKLIST.md` — functional and security tests to complete before launch.

### How to use

1. Open Google AI Studio: https://aistudio.google.com/
2. Choose **Build** / **Build mode**, then create a new web application.
3. Upload this ZIP or add the included files to the project using the Add files option.
4. Open `AI_STUDIO_MASTER_PROMPT.md`, copy its full prompt, and paste it into Build mode.
5. When AI Studio offers Firebase setup, enable Firebase Authentication, Cloud Firestore and
   Firebase Storage if available in the project. Use a supported secure server-side upload flow.
6. Ask the agent to implement the rules in `firestore.rules` and `storage.rules`, adapt them
   to the final schema, and run the tests in `TEST_CHECKLIST.md`.
7. Create the first administrator securely using a trusted server-side Admin SDK script or
   controlled administrative process. Never let a public signup form grant the admin role.
8. Test with one admin account and at least two employee accounts before uploading real records.

### Important

The rules in this pack are **starter templates**, not a security certification. The AI-generated
application must be reviewed and tested before real use. Passport and citizenship files are
highly sensitive personal information. Do not upload real documents until access controls,
storage rules, backups, HTTPS, account recovery and audit logging have been verified.

Do not put service-account JSON, private keys, passwords, Firebase Admin credentials or API
keys in this ZIP, browser code, GitHub, or public folders. Use the platform's server-side
Secrets / environment variables.
