# Store API keys

ShipDeck talks to Apple and Google with API keys that you create once and give to ShipDeck. The
keys go into ShipDeck's encrypted vault (`~/.shipdeck/vault`, its key in your OS keychain). They
never go into `shipdeck.json`, the build log or the SQLite store, so you can commit
`shipdeck.json` safely.

| You want to | You need |
|---|---|
| Generate iOS certificates and profiles, register devices | App Store Connect API key |
| Upload to TestFlight / the App Store | App Store Connect API key |
| Upload to Google Play | Google Play service account key |
| Build and run on the iOS simulator, or publish OTA updates | Nothing |

## App Store Connect API key

You need the **Account Holder** or **Admin** role in App Store Connect to create a team key.

### 1. Create the key

1. Open [App Store Connect → Users and Access → Integrations → App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api).
2. The first time, click **Request Access** and accept the terms. Apple approves this right away for
   most accounts.
3. Under **Team Keys**, click **Generate API Key** (or **+**).
4. Give it a name, such as `ShipDeck`, and choose a role:
   - **App Manager** is enough to upload builds and register devices.
   - **Admin** is needed to create and revoke distribution certificates. Pick **Admin** if you want
     `shipdeck credentials ios generate` to make certificates for you.
5. Click **Generate**.

### 2. Note the three values

| Value | Where it is | Looks like |
|---|---|---|
| **Issuer ID** | Above the keys table, under "Issuer ID" | `69a6de7f-…` (a UUID) |
| **Key ID** | The **Key ID** column of your new key | `ABC123DEFG` (10 characters) |
| **Private key** | **Download** in the key's row | `AuthKey_ABC123DEFG.p8` |

> [!WARNING]
> Apple lets you download the `.p8` file **only once**. Keep it somewhere safe until ShipDeck has it.
> If you lose it, revoke the key and generate a new one.

### 3. Give it to ShipDeck

Run this in your Expo project:

```sh
shipdeck credentials asc-key \
  --key-id ABC123DEFG \
  --issuer-id 69a6de7f-0000-0000-0000-000000000000 \
  --p8 ~/Downloads/AuthKey_ABC123DEFG.p8
```

ShipDeck checks the key against App Store Connect, then stores it in the vault. Add `--no-verify`
to skip the check (for example when you are offline). After that you can delete the `.p8` from
your Downloads folder.

Then:

```sh
shipdeck credentials ios generate --bundle-id com.example.app   # certificate + App Store profile
shipdeck credentials                                             # what's stored, with expiry dates
shipdeck submit --build latest --to app-store                    # upload to TestFlight
```

## Google Play service account key

Google Play uploads use a Google Cloud service account that you invite into Play Console.

### 1. Create the service account

1. Open the [Google Cloud console](https://console.cloud.google.com/) and pick or create a project.
2. Enable the [Google Play Android Developer API](https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com)
   for that project.
3. Go to **IAM & Admin → Service Accounts → Create service account**. Name it, such as `shipdeck`.
   It needs no Google Cloud roles; skip that step.
4. Open the new account, go to **Keys → Add key → Create new key → JSON**. A `.json` file downloads.

### 2. Invite it into Play Console

1. Copy the service account's email (`shipdeck@your-project.iam.gserviceaccount.com`).
2. In [Play Console](https://play.google.com/console), go to **Users and permissions → Invite new users**.
3. Paste the email. Under **App permissions**, add your app and allow at least **Release to
   production, exclude devices, and use Play App Signing** and **Release apps to testing tracks**.
4. Click **Invite user**. Service accounts don't need to accept.

> [!NOTE]
> Google Play only accepts API uploads for an app that already exists in Play Console with **one
> upload done by hand**. Upload your first `.aab` in the Play Console website, then use ShipDeck.
> New permissions can take a few minutes, sometimes up to a day, to reach the API.

### 3. Give it to ShipDeck

```sh
shipdeck credentials play-key --json-key ~/Downloads/your-project-1234abcd.json
```

Then:

```sh
shipdeck credentials android import --keystore upload.jks --alias upload   # your upload keystore
shipdeck submit --build latest --to play --track internal
shipdeck submit --build latest --to play --track production --rollout 10  # staged rollout
```

`shipdeck credentials android import` asks for the keystore and key passwords, or reads them from
`SHIPDECK_KEYSTORE_PASSWORD` and `SHIPDECK_KEY_PASSWORD`. Passwords are never passed as arguments.

## In CI

On a CI runner, the vault is unlocked with `SHIPDECK_VAULT_KEY` from your repository secrets
(`shipdeck ci init` sets this up). Store submissions without a terminal need `--yes`, which counts
as your approval, so keep submit steps in workflows that only you can trigger.

## Revoking

- **Apple:** revoke the key on the same Integrations page. ShipDeck's next call fails with a clear
  error; run `shipdeck credentials asc-key …` with a new key.
- **Google:** delete the key under the service account's **Keys** tab, or remove the service
  account from Play Console.
