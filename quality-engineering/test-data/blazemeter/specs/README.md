# BlazeMeter Test Data: saved specs and catalogs

Owner: Quality Engineering.

These files are copies of what the BlazeMeter APIs served on 2026-11-20. They let you work with no access to the online docs. They hold no account data: we checked them for e-mail addresses and keys.

| File | Source | Auth | Content |
| --- | --- | --- | --- |
| [tdm.openapi.json](tdm.openapi.json) | `https://tdm.blazemeter.com/docs/swagger-ui-init.js`, the object `swaggerDoc` | BlazeMeter API key (Basic) | OpenAPI 3.0.3 "Data Designer API": 34 paths (generate, validate, generator catalog, API publish, trackings, TDM connection, data delete) |
| [asset-repository.swagger.json](asset-repository.swagger.json) | `https://ar.blazemeter.com/api-doc/v3/swagger.json` | none | OpenAPI 3.0.1 Asset Repository: 18 paths (packages, assets, asset data, dependencies, export and import) |
| [generator-functions.json](generator-functions.json) | `GET https://tdm.blazemeter.com/api/v1/generator/functions` | API key | 81 generator functions, with signature, parameters and example |
| [generator-seedlists.json](generator-seedlists.json) | `GET .../generator/seedlists` | API key | 71 seed lists, with columns |
| [generator-cardIssuers.json](generator-cardIssuers.json) | `GET .../generator/cardIssuers` | API key | 23 card issuers |
| [generator-examples.json](generator-examples.json) | `GET .../generator/examples` | API key | 18 example models, with their variants and requirements |

A readable table of the catalogs is in [../generator-functions.md](../generator-functions.md).

The Swagger files do not show everything. The facts that we measured and that the specs do not have (envelopes, errors, limits, defects) are in [../api-reference.md](../api-reference.md).

## Refresh

The `servers` field is empty in both specs. Use the hosts in [../api-reference.md](../api-reference.md#hosts-and-authentication).

```sh
cd quality-engineering/test-data/blazemeter
python3 specs/refresh.py            # download all files again, then build ../generator-functions.md
python3 specs/refresh.py --build    # build ../generator-functions.md from the saved JSON only
```

Check the new files for account data before you commit them.
