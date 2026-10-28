// Invoix Power BI Custom Connector (Power Query M)
// §Wave 4, Item 38: Excel / Power BI Connector

section InvoixConnector;

[DataSource.Kind="InvoixConnector", Publish="InvoixConnector.Publish"]
shared InvoixConnector.Contents = (baseUrl as text, apiKey as text, optional endpoint as text) =>
    let
        targetEndpoint = if endpoint = null or endpoint = "" then "reports/sales-register" else endpoint,
        cleanBaseUrl = if Text.EndsWith(baseUrl, "/") then Text.Start(baseUrl, Text.Length(baseUrl) - 1) else baseUrl,
        fullUrl = cleanBaseUrl & "/api/v1/" & targetEndpoint,
        headers = [
            #"Authorization" = "Bearer " & apiKey,
            #"Accept" = "application/json"
        ],
        response = Web.Contents(fullUrl, [Headers=headers]),
        json = Json.Document(response),
        data = if Record.HasFields(json, "data") then json[data] else json,
        table = if Value.Is(data, type list) then Table.FromList(data, Splitter.SplitByNothing(), null, null, ExtraValues.Error)
                else if Value.Is(data, type record) then Record.ToTable(data)
                else #table({"Result"}, {{data}})
    in
        table;

InvoixConnector = [
    Authentication = [
        Key = [
            KeyLabel = "Invoix API Key",
            Headers = (key) => [#"Authorization" = "Bearer " & key]
        ]
    ],
    Label = "Invoix Accounting & Tax Data"
];

InvoixConnector.Publish = [
    Beta = false,
    Category = "Accounting & Finance",
    ButtonText = { "Invoix Connector", "Connect to Invoix Books" },
    LearnMoreUrl = "https://invoix.app/docs/power-bi",
    SourceImage = InvoixConnector.Icons,
    SourceTypeImage = InvoixConnector.Icons
];

InvoixConnector.Icons = [
    Icon16 = { Extension.Contents("Invoix16.png"), Extension.Contents("Invoix20.png"), Extension.Contents("Invoix24.png"), Extension.Contents("Invoix32.png") },
    Icon32 = { Extension.Contents("Invoix32.png"), Extension.Contents("Invoix40.png"), Extension.Contents("Invoix48.png"), Extension.Contents("Invoix64.png") }
];
