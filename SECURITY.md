# Security

Report a vulnerability in this repository or in the Click Ambassador API to **security@clickambassador.com**. Please
do not open a public issue. Include what you found, how to reproduce it and what it affects; you will get an answer
within three working days.

If an API token was exposed (pasted in a log, committed, shared in a chat), revoke it right away in the dashboard under
Developers, or with `ca tokens revoke <id>`, and create a new one.

This repository is example code. It holds no secrets: tokens are read from the environment and `.env*` files are
ignored by git.
