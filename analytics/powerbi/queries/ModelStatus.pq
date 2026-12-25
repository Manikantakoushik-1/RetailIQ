let
    Data = LoadCsv("ModelStatus", {
        {"kind", type text},
        {"status", type text},
        {"model_id", type text},
        {"as_of", type date},
        {"horizon", Int64.Type},
        {"lookback", Int64.Type},
        {"scored_customers", Int64.Type}
    })
in
    Data
