# Does the regression test catch zero?

Use a Basset build with the 0.5 behavior format. From the Basset checkout, run the following after building.

```sh
node dist/cli.js validate --repo examples/behavior
node dist/cli.js benchmark --repo examples/behavior --case limits/zero --mode full --dry-run
```

Look for one independent Node check and one mutation. To spend one live call with a configured client, replace `--dry-run` with `--local --profile isolated --use-login --agents claude --max-runs 1`.

The fixture incorrectly turns zero into 10. The check covers omitted, zero and positive inputs. The replacement reintroduces only the zero defect. If the agent's tests still pass, Basset fails the trial. [Read the evidence rules](../../docs/behavior.md).
