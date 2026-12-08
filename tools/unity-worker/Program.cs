using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


AssemblyLoadContext.Default.Resolving += (context, name) => {
    var file = Path.Combine(AppContext.BaseDirectory, name.Name + ".dll");
    return File.Exists(file) ? context.LoadFromAssemblyPath(file) : null;
};
Worker.Run(args);

