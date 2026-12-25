let
    Data = LoadCsv("FactChurn", {
        {"customer_id", type text},
        {"probability", type number},
        {"flagged", Int64.Type}
    })
in
    Data
