let
    Data = LoadCsv("DimProduct", {
        {"product_id", type text},
        {"product_name", type text},
        {"category", type text}
    })
in
    Data
