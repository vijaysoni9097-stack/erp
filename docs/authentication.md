# Mobile sign-in

The sign-in screen accepts a mobile number and password. Existing accounts may
continue to sign in with email. New users require a unique mobile number; email is
optional. Set or change the mobile in **Settings → Profile**, or provide it while
creating a user in **User Management**.

Ten-digit Indian numbers without a country code normalize to `+91`. International
numbers should include the country code. Spaces, dashes and parentheses are
normalized for matching. The normalized mobile username has a unique database
index. Customer records can still share family phone numbers; that behavior is
independent of employee usernames.

Startup migrates existing accounts without changing their password hashes or
sessions. Valid existing phone numbers become usernames only when unambiguous.
If legacy accounts share a phone, their email sign-in remains available; assign a
unique mobile in Profile to activate mobile sign-in. The migration preserves
legacy phone text and makes email nullable.

Passwords require **at least five characters**. There is no application maximum
length on account creation, login, password change, administrator reset or reset
link completion. Passwords retain salted scrypt hashing. Changing or resetting a
password revokes existing sessions as before.

When email is omitted, creating an account skips welcome email. Email recovery
remains available for accounts with email; a user without email can ask their
superadmin to reset the password in User Management. No SMS/OTP recovery is added.

Initial operator setup accepts `--mobile` and an optional `--email`:

```sh
cd backend
.venv/bin/python -m app.setup_local --mobile +919876543210
```

The password is entered interactively. Existing email-based provisioning commands
remain supported. Backend startup applies the account migration before normal
requests. Tests use isolated databases and verify legacy sessions, duplicate-phone
handling, optional email, five-character passwords and passwords longer than the
previous 128-character limit.
