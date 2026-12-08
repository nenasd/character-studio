record AnimeScriptStep(string Name, string? Option=null);

static class AnimeOperationPlan {
    public static AnimeScriptStep[] For(string? operation) => operation switch {
        "motion-plan" or "motion-batch" => [new("anime_motion_worker.py")],
        "export" => [new("anime_model_worker.py")],
        "verify-motion-conversion" => [new("probe-native-motion-conversion.py")],
        "verify-source-plan" => [new("probe-native-plan-load.py")],
        "verify-model-conversion" => [new("probe-native-model-export.py")],
        "verify-actor-plan" => [new("build-anime-source-plan.py","--request")],
        "index" => [new("anime-reader.py"),new("anime-index-enrich.py"),new("anime_reader_output.py")],
        _ => [new("anime-reader.py")],
    };
}
