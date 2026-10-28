# Invoix Power BI & Excel Connector

Connect Power BI and Microsoft Excel directly to live Invoix accounting data using our OpenAPI v1 endpoints and Power Query M scripts.

---

## 1. Quick Connect via Power Query (Excel & Power BI)

You can connect directly without installing custom connector binaries using Power Query's built-in Web query feature.

### Step 1: Obtain an API Key
Generate a new API key from **Settings → Public API & Webhooks** or via the API:
```bash
POST /api/v1/api-keys
{
  "name": "Power BI Analytics Connector",
  "scopes": ["reports.read", "invoices.read"]
}
```

### Step 2: Paste Power Query M Snippet

In Power BI or Excel (`Data -> Get Data -> From Other Sources -> Blank Query -> Advanced Editor`), paste:

```powerquery
let
    // Configure parameters
    BaseUrl = "https://app.invoix.com/api/v1",
    ApiKey = "inv_live_YOUR_API_KEY_HERE",
    Report = "reports/sales-register",

    // Execute Request
    Headers = [
        #"Authorization" = "Bearer " & ApiKey,
        #"Accept" = "application/json"
    ],
    Source = Json.Document(Web.Contents(BaseUrl & "/" & Report, [Headers=Headers])),
    Data = Source[data],
    Invoices = Data[invoices],
    Table = Table.FromList(Invoices, Splitter.SplitByNothing(), null, null, ExtraValues.Error),
    Expanded = Table.ExpandRecordColumn(Table, "Column1", 
        {"invoice_no", "invoice_date", "customer_name", "sub_total", "tax_total", "grand_total"}, 
        {"Invoice No", "Date", "Customer", "Sub Total", "Tax Total", "Grand Total"}
    ),
    Typed = Table.TransformColumnTypes(Expanded, {
        {"Invoice No", type text},
        {"Date", type date},
        {"Customer", type text},
        {"Sub Total", Currency.Type},
        {"Tax Total", Currency.Type},
        {"Grand Total", Currency.Type}
    })
in
    Typed
```

---

## 2. Live Excel Export with Native Formulas

You can also download a spreadsheet with native recalculating Excel formulas from:
```
GET /api/v1/export/sales-register.xlsx?from=2026-04-01&to=2026-06-30
```
- CGST, SGST, IGST columns are live formulas (`=ROUND(D2*0.09, 2)`).
- Invoice Total is a live row sum (`=SUM(D2:G2)`).
- Grand Total row at the bottom dynamically recalculates when you edit any cell.

---

## 3. Power BI Custom Connector (`.mez`)

The source files for building the certified custom connector are located in `definitions/invoix-powerbi/InvoixConnector.pq`.
Compile into a `.mez` bundle and place in:
`Documents\Power BI Desktop\Custom Connectors\InvoixConnector.mez`.
