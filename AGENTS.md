# Basset development

Use Node.js 24.12+ and npm. Run `npm ci`, `npm test` and `npm run build` before handing off changes. Check the compiled CLI with `node dist/cli.js --help`. Use Collie as the first integration target when available.

Keep plans free of agent calls. Live runs consume model quota and require trusted cases. Never commit credentials, private outputs or local transcripts. Separate protocol observations, deterministic evidence and advisory review. Test missing evidence and interrupted runs alongside successful cases.

An npm release requires explicit approval.
