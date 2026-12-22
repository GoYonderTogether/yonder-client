# Yonder internal preview

Use the newest green `main` push with a Mac artifact. Match SHA and architecture in `build-info.txt`, then run `shasum -a 256 -c SHA256SUMS`. Mac/Web expire within 30/7 days. Web is a bundle only.

Any signed-in reader can download artifacts. Leave `YONDER_PUBLIC_PREVIEW_ARTIFACTS` unset for privacy. The ad-hoc, unnotarized Mac app shares stable’s identity. Never replace stable or publish previews.

Debug with isolated credentials and `YONDER_LOCAL_DEBUG_PROFILE=1`. Production is the default. Keep secrets out of builds.
