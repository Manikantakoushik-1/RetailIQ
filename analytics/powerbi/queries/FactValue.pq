let
    Data = LoadCsv("FactValue", {
        {"customer_id", type text},
        {"expected_gross", type number},
        {"historical_rate", type number}
    })
in
    Data
