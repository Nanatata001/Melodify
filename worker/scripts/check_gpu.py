"""Report which ONNX Runtime execution providers actually run on this machine.

Usage: .venv\\Scripts\\python.exe scripts\\check_gpu.py
Needs `onnx` and one onnxruntime build (onnxruntime, onnxruntime-gpu or onnxruntime-directml).
"""

import time

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper


def tiny_model() -> bytes:
    """A 1024x1024 MatMul: big enough that a GPU provider must really execute."""
    x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1024, 1024])
    y = helper.make_tensor_value_info("y", TensorProto.FLOAT, [1024, 1024])
    w = helper.make_tensor("w", TensorProto.FLOAT, [1024, 1024], np.ones((1024, 1024), np.float32).ravel())
    graph = helper.make_graph([helper.make_node("MatMul", ["x", "w"], ["y"])], "g", [x], [y], [w])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
    model.ir_version = 8
    return model.SerializeToString()


def main() -> None:
    print("onnxruntime", ort.__version__, "available:", ort.get_available_providers())
    model = tiny_model()
    x = np.random.rand(1024, 1024).astype(np.float32)
    for provider in ort.get_available_providers():
        try:
            sess = ort.InferenceSession(model, providers=[provider])
            used = sess.get_providers()[0]
            sess.run(None, {"x": x})  # warm-up
            t = time.perf_counter()
            for _ in range(20):
                sess.run(None, {"x": x})
            ms = (time.perf_counter() - t) / 20 * 1000
            print(f"OK   {provider:28s} used={used} {ms:.1f} ms/run")
        except Exception as e:  # noqa: BLE001 - report every failure
            print(f"FAIL {provider:28s} {type(e).__name__}: {str(e).splitlines()[0]}")


if __name__ == "__main__":
    main()
