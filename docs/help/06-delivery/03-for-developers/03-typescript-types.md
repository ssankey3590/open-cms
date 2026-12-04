# TypeScript types

OpenCMS generates TypeScript types that describe exactly what the Delivery API returns for your
content types, so your website's code knows every field.

- Download them from **Delivery → TypeScript types → Download types**, or
- fetch them in your build with a delivery token:

```bash
curl -H "Authorization: Bearer $OPENCMS_TOKEN" https://cms.example.com/v1/delivery/types -o src/opencms.ts
```

Fetch them again whenever the content model changes.
