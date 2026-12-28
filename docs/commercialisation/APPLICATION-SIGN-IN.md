# Local application sign-in

Use the existing local customer preview with temporary Pro and local customer inference enabled. Register the exact callback `http://127.0.0.1:48962/auth/callback` with each supported app. The listener runs on loopback and starts only when a user chooses browser sign-in. Some providers require HTTPS or an approved app. If a provider refuses the loopback URL, keep that integration on manual setup.

Provide the following values to the API process through the host's protected configuration. Keep them out of browser configuration, source control, logs and chat.

| Provider | Server environment variables | Requested access |
|---|---|---|
| Gmail | `ATHENA_GOOGLE_CLIENT_ID`, `ATHENA_GOOGLE_CLIENT_SECRET` | Gmail compose. Athena only creates drafts. |
| Google Ads | Same Google variables plus `ATHENA_GOOGLE_ADS_DEVELOPER_TOKEN` | Google Ads account access. Athena checks campaign reads for the customer ID entered by the user. |
| Figma | `ATHENA_FIGMA_CLIENT_ID`, `ATHENA_FIGMA_CLIENT_SECRET` | Current user and file content read. |
| Mailchimp | `ATHENA_MAILCHIMP_CLIENT_ID`, `ATHENA_MAILCHIMP_CLIENT_SECRET` | Mailchimp account access. Athena resolves the data centre and creates unsent drafts. |

Instagram requires a separately reviewed HTTPS callback and a Meta app with Instagram professional account access. The local preview supports a manually supplied token.

Restart the local API after configuring the provider. In Applications, select the provider, confirm your Athena password and choose the browser sign-in button. Approve the requested permissions on the provider page. Athena checks the session, company, plan, emergency stop and provider access before enabling the connector. Browser sign-in links are single-use and expire after five minutes. Connections expire at the earliest of the provider expiry, one hour, session expiry or API restart. Disconnect removes Athena's local access. Manage provider-side grants through the provider account.

The emergency stop blocks new connections and operations. The local preview must have an authorised owner release the stop through the existing Security controls before live use. Do not expose the loopback listener through a public proxy.
