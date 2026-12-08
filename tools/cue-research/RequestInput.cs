// Research-only input handling: tolerant request parsing and package lookup with readable failures instead of
// unhandled exceptions (which surface as dotnet.exe crash reports).
using System.Text.Json;
using System.Text.Json.Serialization;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;

sealed class ResearchInputException(string code, string message) : Exception(message) { public string Code { get; } = code; }

// "packages": "A" is accepted as ["A"]; null stays null.
sealed class StringOrArrayConverter : JsonConverter<string[]>
{
    public override string[]? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.Null) return null;
        if (reader.TokenType == JsonTokenType.String) return [reader.GetString()!];
        if (reader.TokenType != JsonTokenType.StartArray) throw new JsonException("문자열 또는 문자열 배열이어야 합니다.");
        var items = new List<string>();
        while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
        {
            if (reader.TokenType != JsonTokenType.String) throw new JsonException("배열 항목은 문자열이어야 합니다.");
            items.Add(reader.GetString()!);
        }
        return items.ToArray();
    }
    public override void Write(Utf8JsonWriter writer, string[] value, JsonSerializerOptions options) => JsonSerializer.Serialize(writer, value);
}

static class RequestInput
{
    public static T Load<T>(string file)
    {
        if (!File.Exists(file)) throw new ResearchInputException("REQUEST_NOT_FOUND", "요청 JSON 파일이 없습니다: " + file);
        var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true, AllowTrailingCommas = true, ReadCommentHandling = JsonCommentHandling.Skip };
        options.Converters.Add(new StringOrArrayConverter());
        try { return JsonSerializer.Deserialize<T>(File.ReadAllText(file), options) ?? throw new ResearchInputException("REQUEST_EMPTY", "요청 JSON이 비어 있습니다."); }
        catch (JsonException error)
        {
            var at = error.Path is null ? "" : $" (위치 {error.Path}, 줄 {error.LineNumber + 1})";
            var escape = error.Message.Contains("escap", StringComparison.OrdinalIgnoreCase) || error.InnerException?.Message.Contains("escap", StringComparison.OrdinalIgnoreCase) == true;
            throw new ResearchInputException("REQUEST_JSON_INVALID", escape
                ? $"요청 JSON의 경로에 백슬래시가 하나만 있습니다{at}. \"D:\\\\mongil\"처럼 두 번 쓰거나 \"D:/mongil\"처럼 /를 쓰세요."
                : $"요청 JSON을 읽지 못했습니다{at}: {error.Message}");
        }
    }

    // A missing package is an input error with nearby candidates, not a crash.
    public static IPackage LoadPackage(IFileProvider provider, string path)
    {
        if (provider.TryLoadPackage(path, out var package)) return package;
        var name = Path.GetFileNameWithoutExtension(path);
        var similar = provider.Files.Keys.Where(k => k.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase) && string.Equals(Path.GetFileNameWithoutExtension(k), name, StringComparison.OrdinalIgnoreCase)).Take(5).ToArray();
        throw new ResearchInputException("PACKAGE_NOT_FOUND", $"게임 파일에 없는 패키지입니다: {path}" + (similar.Length > 0 ? " · 같은 이름의 경로: " + string.Join(", ", similar) : " · 같은 이름의 패키지도 없습니다. 경로와 버전·키·매핑을 확인하세요."));
    }
}
