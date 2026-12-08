# Static Bank Payment QR Image

Place your official bank transfer QR code image at:

```
apps/web/public/images/payment-qr.png
```

Alternatively, upload or replace the QR image securely anytime from the **Super Admin Portal** at `/admin/settings` (requires Super Admin TOTP MFA verification and creates an audit log entry).

> Do NOT commit placeholder or fake QR payment images. When no real QR image and bank details are configured, HanaProxy automatically shows an unconfigured state and disables production checkout.
