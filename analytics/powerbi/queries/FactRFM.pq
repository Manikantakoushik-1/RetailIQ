let
    Data = LoadCsv("FactRFM", {
        {"customer_id", type text},
        {"recency_days", Int64.Type},
        {"frequency", Int64.Type},
        {"monetary", Currency.Type},
        {"recency_score", Int64.Type},
        {"frequency_score", Int64.Type},
        {"monetary_score", Int64.Type},
        {"segment", type text}
    })
in
    Data
