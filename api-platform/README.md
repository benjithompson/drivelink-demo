# API Platform

Owner: API Platform team.

This folder holds the public API contracts.

| Path | Content |
| --- | --- |
| [contracts/mobile-api/](contracts/mobile-api/) | The DriveLink mobile API: `openapi.yaml`, the scenario catalog `scenarios.yaml`, and the generated examples (`examples/`, `examples-raw/`). |
| [contracts/.spectral.yaml](contracts/.spectral.yaml) | The OpenAPI lint rules. |
| [scripts/](scripts/) | `extract-examples.py` writes `examples/` from the contract. `lint-api.sh` checks the contract. |
| [docs/mobile-api.md](docs/mobile-api.md) | How the contract, the examples and the scenarios work. |

## Check the contract

```sh
api-platform/scripts/lint-api.sh                    # needs npx (Spectral) and Python 3 with PyYAML
python3 api-platform/scripts/extract-examples.py    # after a change to openapi.yaml
```

Other teams read the contract from this folder: the Android app (Mobile Apps team) and the virtual services (Quality Engineering).
