# GitHub Push & PAT Permission Troubleshooting Guide

This guide covers the exact errors encountered while pushing `StegenoGraphy` to `https://github.com/dhruvin2303/StegenoGraphy.git` on macOS, and how to fix each one.

> **Security note:** Never paste or commit a Personal Access Token (PAT) into files, chat messages, or Git history.

---

## 1. Error: `Permission to dhruvin2303/StegenoGraphy.git denied to priyauw.` (HTTP 403)

**Cause:** macOS Keychain (`credential.helper=osxkeychain`) returned cached credentials for `priyauw` instead of `dhruvin2303`.

### Fix A — Use `dhruvin2303` for this repo only (keeps `priyauw` working for other repos)

```bash
git remote set-url origin https://dhruvin2303@github.com/dhruvin2303/StegenoGraphy.git
git push origin main
```

When prompted for a password, paste a **GitHub Personal Access Token (PAT)** created under `dhruvin2303` (nothing appears on screen while pasting — press **Enter**).

### Fix B — Erase cached `github.com` credentials from macOS Keychain

```bash
printf "protocol=https\nhost=github.com\n\n" | git credential-osxkeychain erase
```

You can also open **Keychain Access**, search for `github.com`, and remove any `github.com` or `git:https://github.com` entries tied to `priyauw` (Sourcetree or other Git clients can store separate entries).

---

## 2. Error: `Permission to dhruvin2303/StegenoGraphy.git denied to dhruvin2303.` (HTTP 403)

**Cause:** Git is now authenticating as `dhruvin2303`, but the PAT you entered does **not** have write permission to push to the repository.

### Fix PAT permissions on GitHub

Log into GitHub as **`dhruvin2303`** and open **Settings → Developer settings → Personal access tokens**:

- **Classic token (`ghp_...`)** *(recommended for simplicity)*:
  1. Open **Tokens (classic)** and click your token (or generate a new one).
  2. Check the top-level **`repo`** checkbox so all sub-scopes are enabled.
  3. Click **Update token** (or **Generate token**).

- **Fine-grained token (`github_pat_...`)**:
  1. Open **Fine-grained tokens** and click your token.
  2. Set **Resource owner** to `dhruvin2303`.
  3. Under **Repository access**, select **All repositories** or **Only select repositories → `dhruvin2303/StegenoGraphy`**.
  4. Under **Permissions → Repository permissions → Contents**, change it to **Read and write** *(defaults to No access / Read-only)*.
  5. Save your changes.

### If you generated a brand-new token

Clear the previously cached `dhruvin2303` entry, then push again and paste the new token:

```bash
printf "protocol=https\nhost=github.com\nusername=dhruvin2303\n\n" | git credential-osxkeychain erase
git push origin main
```

---

## 3. Editor Popup: "You don't have permissions to push... Would you like to create a fork?"

**Cause:** This popup is triggered whenever the editor's **Sync Changes** button hits a `403` from `git push`.

- Click **Cancel** (do **not** click **Create Fork**).
- Do **not** click **`Antigravity: Sign Out`** — that signs you out of the editor itself, not GitHub.
- Fix the underlying `git` credentials using Section 1 and Section 2 above, then retry **Sync Changes** or push from Terminal.

---

## 4. Alternative: Error `git@github.com: Permission denied (publickey).`

If your remote uses SSH (`git@github.com:...`) instead of HTTPS, you need an SSH key added to `dhruvin2303` on GitHub:

```bash
# Check for loaded keys
ssh-add -l

# Generate a new key if you don't have one
ssh-keygen -t ed25519 -C "dhruvintalaviya2303@gmail.com"
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/id_ed25519

# Copy public key, then add it on GitHub: Settings → SSH and GPG keys
pbcopy < ~/.ssh/id_ed25519.pub

# Verify (should greet dhruvin2303)
ssh -T git@github.com
```

To switch back to HTTPS instead:

```bash
git remote set-url origin https://dhruvin2303@github.com/dhruvin2303/StegenoGraphy.git
```

---

## 5. Quick Checklist If Push Still Fails

- Confirm the remote URL points to the right repo:
  ```bash
  git remote -v
  ```
- Confirm the active credential helper:
  ```bash
  git config --show-origin --get-all credential.helper
  ```
- Verify the PAT was created while signed into **`dhruvin2303`** and has **not expired**.
- Check **`dhruvin2303/StegenoGraphy` → Settings → Branches** and **Rules → Rulesets** to ensure direct pushes to `main` are allowed.
- Check recent Git output in the editor (**Open Git Log**) to confirm whether GitHub reports `denied to priyauw` or `denied to dhruvin2303`.
