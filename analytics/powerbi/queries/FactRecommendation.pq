let
    Data = LoadCsv("FactRecommendation", {
        {"customer_id", type text},
        {"product_id", type text},
        {"rank", Int64.Type},
        {"score", type number},
        {"mode", type text}
    })
in
    Data
