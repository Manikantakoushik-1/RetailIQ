let
    Data = LoadCsv("FactSales", {
        {"line_id", type text},
        {"order_id", type text},
        {"customer_id", type text},
        {"product_id", type text},
        {"day", type date},
        {"country", type text},
        {"kind", type text},
        {"quantity", Int64.Type},
        {"amount", Currency.Type}
    })
in
    Data
