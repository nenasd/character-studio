using AssetStudio;
using AObject = AssetStudio.Object;

// Original Animator controller structure: Animator -> layer -> state -> leaf clips.
// Only serialized controller data is read; no names are matched here. Consumers decide
// whether two Animators' states relate (for example the same full state path hash).
static class UnityAnimatorStates {
    public sealed record Result(List<object> States, List<object> Failures);

    public static Result Read(IEnumerable<GameObject> nodes, Func<AObject, string> identity, Func<Transform, string> transformPath) {
        var states = new List<object>(); var failures = new List<object>(); var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var go in nodes) {
            var animator = go.m_Animator;
            if (animator == null || !seen.Add(identity(animator)) || !animator.m_Controller.TryGet(out RuntimeAnimatorController runtime)) continue;
            var animatorPath = go.m_Transform != null ? transformPath(go.m_Transform) : go.m_Name;
            try {
                var replacements = new Dictionary<string, AnimationClip>(StringComparer.Ordinal);
                var controller = runtime as AnimatorController;
                if (runtime is AnimatorOverrideController overrides) {
                    if (!overrides.m_Controller.TryGet(out RuntimeAnimatorController baseRuntime) || baseRuntime is not AnimatorController baseController) throw new InvalidDataException("OVERRIDE_BASE_CONTROLLER_MISSING");
                    controller = baseController;
                    foreach (var entry in overrides.m_Clips)
                        if (entry.m_OriginalClip.TryGet(out AnimationClip original) && entry.m_OverrideClip.TryGet(out AnimationClip replacement)) replacements[identity(original)] = replacement;
                }
                if (controller == null) throw new InvalidDataException("CONTROLLER_TYPE_UNSUPPORTED");
                var constant = ReadConstant(controller);
                var names = new Dictionary<uint, string>();
                foreach (var pair in controller.m_TOS) names.TryAdd(pair.Key, pair.Value);
                var clips = controller.m_AnimationClips.Select(p => p.TryGet(out AnimationClip clip) ? (replacements.TryGetValue(identity(clip), out var swapped) ? swapped : clip) : null).ToList();
                for (int layerIndex = 0; layerIndex < constant.m_LayerArray.Length; layerIndex++) {
                    var layer = constant.m_LayerArray[layerIndex];
                    if (layer.m_StateMachineIndex >= constant.m_StateMachineArray.Length) throw new InvalidDataException("LAYER_STATE_MACHINE_OUT_OF_RANGE");
                    var machine = constant.m_StateMachineArray[layer.m_StateMachineIndex]; var motionSet = (int)layer.m_StateMachineMotionSetIndex;
                    foreach (var state in machine.m_StateConstantArray) {
                        var leaves = new List<string>();
                        if (motionSet < state.m_BlendTreeConstantIndexArray.Length) {
                            var treeIndex = state.m_BlendTreeConstantIndexArray[motionSet];
                            if (treeIndex >= 0 && treeIndex < state.m_BlendTreeConstantArray.Length)
                                foreach (var node in state.m_BlendTreeConstantArray[treeIndex].m_NodeArray)
                                    if (node.m_ChildIndices.Length == 0 && node.m_ClipID < clips.Count && clips[(int)node.m_ClipID] is { } leaf) leaves.Add("unity:" + identity(leaf));
                        }
                        states.Add(new {
                            animator = identity(animator), animatorPath, controller = controller.m_Name, layer = layerIndex,
                            layerName = names.GetValueOrDefault(layer.m_Binding), layerBlending = layer.m_LayerBlendingMode, motionSet,
                            stateHash = (int)state.m_FullPathID, state = names.GetValueOrDefault(state.m_FullPathID), clips = leaves.Distinct(StringComparer.Ordinal).ToArray()
                        });
                    }
                }
            } catch (Exception error) {
                failures.Add(new { animator = identity(animator), animatorPath, reason = error.Message });
            }
        }
        return new Result(states, failures);
    }

    // AssetStudio reads and discards the controller constant; re-read it from the original bytes.
    static ControllerConstant ReadConstant(AnimatorController controller) {
        var reader = controller.reader; var position = reader.Position;
        try { reader.Reset(); reader.ReadAlignedString(); reader.ReadUInt32(); return new ControllerConstant(reader); }
        finally { reader.Position = position; }
    }
}
