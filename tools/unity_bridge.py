"""Reuse AnimeStudio's managed loaders/converters without a Unity Editor.

This module is extraction-side only. Dependencies stay under .cache/pythonnet;
no Python or .NET component is embedded in the independent desktop viewer.
"""
import os
import pathlib
import sys
from worker_runtime import configure_worker_errors

configure_worker_errors()

ROOT = pathlib.Path(__file__).resolve().parents[1]
VENDOR = ROOT / 'extraction/zzz/tools/AnimeStudioUltimate/bin'


def load_runtime(vendor=VENDOR):
    vendor = pathlib.Path(vendor).resolve()
    sys.path.insert(0, str(ROOT / '.cache/pythonnet'))
    sys.path.insert(0, str(vendor))
    import pythonnet
    pythonnet.load('coreclr', runtime_config=str(vendor / 'AnimeStudio.CLI.runtimeconfig.json'))
    import clr
    # Keep this handle alive: native ACL/FBX libraries are resolved here.
    native_directory = os.add_dll_directory(str(vendor))
    os.environ['PATH'] = str(vendor) + os.pathsep + os.environ['PATH']
    clr.AddReference(str(vendor / 'AnimeStudio.dll'))
    clr.AddReference(str(vendor / 'AnimeStudio.Utility.dll'))
    return clr, native_directory


def load_assets(files, cab_map=None):
    """Load explicitly selected source blocks and optionally their CAB closure."""
    from System import Array, String
    from AnimeStudio import AssetsManager, AssetsHelper, GameManager, GameType
    manager = AssetsManager()
    manager.Game = GameManager.GetGame(GameType.ZZZ)
    manager.Silent = True
    if cab_map:
        if not AssetsHelper.LoadCABMap(str(pathlib.Path(cab_map).resolve())):
            raise RuntimeError('CAB dependency map could not be loaded')
        manager.ResolveDependencies = True
    manager.LoadFiles(Array[String]([str(pathlib.Path(f).resolve()) for f in files]), False)
    return manager


def all_objects(manager):
    return [obj for file in manager.assetsFileList for obj in file.Objects]


def model_options(game, collect_animations=True, materials=True):
    """Mirror upstream options while making material/animation collection explicit."""
    from System import Boolean, Int32, String, ValueTuple
    from System.Collections.Generic import Dictionary, HashSet
    from AnimeStudio import ModelConverter, ImageFormat, Material
    options = ModelConverter.Options()
    options.game = game
    options.collectAnimations = collect_animations
    options.exportAnimations = True
    options.exportMaterials = materials
    options.imageFormat = ImageFormat.Png
    options.materials = HashSet[Material]()
    options.uvs = Dictionary[String, ValueTuple[Boolean, Int32]]()
    for i in range(8):
        options.uvs[f'UV{i}'] = ValueTuple[Boolean, Int32](i < 2, i)
    options.texs = Dictionary[String, Int32]()
    return options


if __name__ == '__main__':
    clr, native_directory = load_runtime()
    from System.Reflection import Assembly
    for filename in ['AnimeStudio.dll', 'AnimeStudio.Utility.dll']:
        assembly = Assembly.LoadFrom(str(VENDOR / filename))
        for kind in assembly.GetTypes():
            if kind.Name in ['AssetsManager', 'GameManager', 'Game', 'ModelConverter', 'Options', 'ImportedFrame', 'AssetMap']:
                print(kind.FullName)
                print(' properties:', ', '.join(p.Name for p in kind.GetProperties()))
                print(' fields:', ', '.join(p.Name for p in kind.GetFields()))
                print(' methods:', '; '.join(str(p) for p in kind.GetMethods() if p.DeclaringType == kind)[:1800])
