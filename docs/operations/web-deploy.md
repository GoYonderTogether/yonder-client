# Web deploy

`web-deploy.yml` deploys a tagged prerelease to `/beta/` for eligible users who opt in. `promote-stable.yml` promotes the accepted directory to `/`. Failed version/SHA probes restore the prior target. Keep five newest snapshots plus each channel’s current and previous. Restore `web/previous` and verify `/build-version.json` for stable rollback.

Fixed timestamps can cause false 304s. Require current HTML (200) on old conditional requests. Retain shared immutable assets for old tabs, reject filename collisions and verify old MIME/hash and missing-file 404s. Monitor disk growth. Pruning needs separate authorization.

Deploy nginx and executor separately. Run `deploy/test-nginx-yonder-web.py` and `nginx -t` before reload. Restoring both backups loses old-chunk protection.
