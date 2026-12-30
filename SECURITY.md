# Security

Please report a security problem privately: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for it.

Fixes go into the latest version only.

## What to expect from Workstead

The office can start work, approve commands and stop agents, so treat access to it like access to your terminal.

- It listens on `127.0.0.1` and has no sign-in. Setting `host` to anything else lets other computers in without a password.
- It refuses requests with an unknown `Host` header, from another website's `Origin`, that are not JSON, or that are larger than 64 KB. It only controls sessions it already knows.
- Other programs and users on the same computer can reach it.
- With `debug` on, raw OpenCode events are written to your temp folder and can contain parts of your conversations.
