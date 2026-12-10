"""Train reproducible NVIDIA PhysicsNeMo estimators on observed SOFIE slots.

These estimators fill gaps for a scenario dataset. They never turn an estimated
value into an observation, and no held-out observation enters fitting or early
stopping. Grid flow has no measured target and is deliberately not learned.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np


FEATURE_NAMES = (
    "hour_sin", "hour_cos", "weekday_sin", "weekday_cos",
    "year_sin", "year_cos", "shortwave_radiation_kw_m2",
    "temperature_c_div_40", "wind_speed_mps_div_20", "elapsed_days_div_365",
)


@dataclass(frozen=True)
class FittedEstimator:
    predictions_kw: np.ndarray
    checkpoint_sha256: str
    train_rows: int
    validation_rows: int
    test_rows: int
    validation_mae_kw: float
    test_mae_kw: float | None
    test_rmse_kw: float | None
    epochs_run: int


def fit_estimator(
    *, name: str, features: np.ndarray, observed_kw: np.ndarray,
    train_mask: np.ndarray, test_mask: np.ndarray, checkpoint: Path,
    seed: int = 42, max_epochs: int = 80,
) -> FittedEstimator:
    """Fit a PhysicsNeMo MLP, with chronological validation inside training.

    ``observed_kw`` uses NaN where coverage is inadequate. Only fully observed
    pre-test rows enter the fit. A fixed feature scale and log1p target keep
    training stable while retaining the physical non-negative output bound.
    """

    try:
        import torch
        from physicsnemo.models.mlp.fully_connected import FullyConnected
    except ImportError as error:
        raise RuntimeError(
            "NVIDIA PhysicsNeMo is required: install CPU PyTorch and "
            "nvidia-physicsnemo in the backend environment"
        ) from error

    if features.ndim != 2 or features.shape[1] != len(FEATURE_NAMES):
        raise ValueError("Unexpected PhysicsNeMo feature shape")
    valid = np.isfinite(observed_kw)
    training_indices = np.flatnonzero(train_mask & valid)
    testing_indices = np.flatnonzero(test_mask & valid)
    if len(training_indices) < 100 or len(testing_indices) < 20:
        raise ValueError(f"Insufficient measured {name} slots for train/test evaluation")
    train_count = max(1, int(len(training_indices) * 0.85))
    fitting = training_indices[:train_count]
    validating = training_indices[train_count:]
    if len(validating) < 20:
        raise ValueError(f"Insufficient {name} rows for chronological validation")

    torch.manual_seed(seed)
    torch.set_num_threads(2)
    inputs = torch.from_numpy(features.astype(np.float32))
    labels_log = np.log1p(np.maximum(observed_kw, 0.0))
    center = float(np.mean(labels_log[fitting]))
    scale = max(float(np.std(labels_log[fitting])), 0.1)
    targets = torch.from_numpy(np.nan_to_num((labels_log - center) / scale).astype(np.float32))
    model = FullyConnected(
        in_features=len(FEATURE_NAMES), out_features=1,
        layer_size=64, num_layers=3, activation_fn="silu",
    )
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.001, weight_decay=0.0001)
    best_loss = math.inf
    best_state = None
    stale = 0
    batch_size = 512
    epochs_run = 0
    rng = np.random.default_rng(seed)
    for epoch in range(max_epochs):
        model.train()
        for batch in np.array_split(rng.permutation(fitting), max(1, math.ceil(len(fitting) / batch_size))):
            estimate = model(inputs[batch]).squeeze(-1)
            loss = torch.nn.functional.smooth_l1_loss(estimate, targets[batch])
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()
        model.eval()
        with torch.inference_mode():
            predicted = model(inputs[validating]).squeeze(-1)
            val_loss = float(torch.nn.functional.smooth_l1_loss(predicted, targets[validating]))
        epochs_run = epoch + 1
        if val_loss < best_loss - 1e-4:
            best_loss = val_loss
            best_state = {key: value.detach().clone() for key, value in model.state_dict().items()}
            stale = 0
        else:
            stale += 1
            if stale >= 10:
                break
    assert best_state is not None
    model.load_state_dict(best_state)
    model.eval()
    with torch.inference_mode():
        normalized = np.concatenate([
            model(chunk).squeeze(-1).cpu().numpy()
            for chunk in inputs.split(2048)
        ])
    predictions = np.maximum(np.expm1(np.clip(normalized * scale + center, -15, 12)), 0.0)
    if name == "solar":
        # Zero irradiance cannot make PV; this is an explicit physical boundary.
        predictions[features[:, 6] <= 0] = 0.0
    predictions = predictions.astype(np.float64)

    checkpoint.parent.mkdir(parents=True, exist_ok=True)
    model.save(str(checkpoint))
    checksum = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
    validation_error = predictions[validating] - observed_kw[validating]
    test_error = predictions[testing_indices] - observed_kw[testing_indices]
    return FittedEstimator(
        predictions_kw=predictions, checkpoint_sha256=checksum,
        train_rows=len(fitting), validation_rows=len(validating),
        test_rows=len(testing_indices),
        validation_mae_kw=round(float(np.mean(np.abs(validation_error))), 4),
        test_mae_kw=round(float(np.mean(np.abs(test_error))), 4),
        test_rmse_kw=round(float(np.sqrt(np.mean(test_error ** 2))), 4),
        epochs_run=epochs_run,
    )
