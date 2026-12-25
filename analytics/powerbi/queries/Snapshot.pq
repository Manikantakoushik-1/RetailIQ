let
    Data = LoadCsv("Snapshot", {
        {"dataset", type text},
        {"currency", type text},
        {"start", type date},
        {"end", type date},
        {"timezone", type text},
        {"generated_at", type text},
        {"gross_sales", Currency.Type},
        {"return_amount", Currency.Type},
        {"net_revenue", Currency.Type},
        {"sale_orders", Int64.Type},
        {"return_orders", Int64.Type},
        {"transactions", Int64.Type},
        {"line_items", Int64.Type},
        {"units_sold", Int64.Type},
        {"units_returned", Int64.Type},
        {"net_units", Int64.Type}
    })
in
    Data
