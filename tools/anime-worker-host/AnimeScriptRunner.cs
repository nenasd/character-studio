using System.Diagnostics;
using System.Text.Json;

// Process/pipes/descendant cleanup stay under the caller's WorkerProcessLimit job.
sealed class AnimeScriptRunner(string workspace, string requestFile) {
    public async Task<int> RunAsync(AnimeScriptStep step) {
    var name=step.Name;var option=step.Option;
    var script=Path.Combine(workspace,"tools",name);
    if(!File.Exists(script))throw new FileNotFoundException("Anime reader script is missing",script);
    var start=new ProcessStartInfo("py") {UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden,RedirectStandardOutput=true,RedirectStandardError=true};
    start.ArgumentList.Add("-3");start.ArgumentList.Add(script);if(option is not null)start.ArgumentList.Add(option);start.ArgumentList.Add(requestFile);
    start.Environment["PYTHONDONTWRITEBYTECODE"]="1";
    using var process=Process.Start(start)??throw new InvalidOperationException("Could not start Python reader");
    var stdout=process.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
    var stderr=process.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
    await process.WaitForExitAsync();
    var stopped=WorkerProcessLimit.TerminateDescendants();
    await Task.WhenAll(stdout,stderr);
    if(stopped>0){Console.WriteLine(JsonSerializer.Serialize(new {status="failed",code="WORKER_DESCENDANTS_LEFT_RUNNING",message="Worker exited with active child processes; they were terminated",terminatedChildren=stopped}));return 1;}
    return process.ExitCode;
    }
}
