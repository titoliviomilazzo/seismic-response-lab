"""Generate all response cases from synthetic ground motions and idealized structures."""

import json
from pathlib import Path

import numpy as np
from scipy.linalg import cho_factor, cho_solve, eigvalsh


G = 9.80665
RECORD_DT = 0.02
SOLVER_DT = 0.005
DISPLAY_DT = 0.05
BASE_PGA = 0.12
FLOOR_HEIGHT = 3.2
FLOOR_MASS = 200.0  # t
STORY_STIFFNESS = 88000.0  # kN/m
DAMPING = 0.05
WAVES = (
    ("short", "단주기 진동형", "짧은 주기의 빠른 진동을 중심으로 한 지진파", 12),
    ("pulse", "펄스형", "짧은 시간에 큰 진폭이 모이는 지진파", 14),
    ("long", "긴 지속형", "여러 주기 성분이 비교적 오래 이어지는 지진파", 20),
)


def time_axis(duration, dt):
    return np.linspace(0, duration, round(duration / dt) + 1)


def ground_motion(key, time, duration):
    if key == "short":
        carrier = np.sin(2 * np.pi * 4.0 * time) + 0.24 * np.sin(2 * np.pi * 6.3 * time + 0.7)
        envelope = np.exp(-((time - 4.5) / 1.35) ** 2)
    elif key == "pulse":
        carrier = np.sin(2 * np.pi * 1.05 * (time - 5.6)) + 0.24 * np.sin(2 * np.pi * 3.2 * time)
        envelope = np.exp(-((time - 5.6) / 0.88) ** 2)
    elif key == "long":
        carrier = (0.61 * np.sin(2 * np.pi * 0.70 * time + 0.2)
                   + 0.35 * np.sin(2 * np.pi * 1.27 * time)
                   + 0.38 * np.sin(2 * np.pi * 2.31 * time + 0.10 * time**2))
        envelope = 0.49 + 0.36 * np.sin(2 * np.pi * time / 7.5) ** 2
    else:
        raise ValueError(f"Unknown synthetic record type: {key}")
    signal = carrier * envelope * np.sin(np.pi * time / duration) ** 2
    return signal * (BASE_PGA / np.max(np.abs(signal)))


def integrate(acceleration, mass, stiffness, damping):
    """Average-acceleration Newmark integration for linear motion relative to the ground."""
    dt = SOLVER_DT
    gamma, beta = 0.5, 0.25
    system = cho_factor(mass + gamma * dt * damping + beta * dt**2 * stiffness)
    displacement = np.zeros(mass.shape[0])
    velocity = np.zeros_like(displacement)
    relative_acceleration = np.full_like(displacement, -acceleration[0])
    motion = np.zeros((len(acceleration), len(displacement)))
    influence = mass.sum(axis=1)

    for i, ground in enumerate(acceleration[1:], start=1):
        displacement_predictor = displacement + dt * velocity + (0.5 - beta) * dt**2 * relative_acceleration
        velocity_predictor = velocity + (1 - gamma) * dt * relative_acceleration
        residual = -influence * ground - damping @ velocity_predictor - stiffness @ displacement_predictor
        relative_acceleration = cho_solve(system, residual)
        displacement = displacement_predictor + beta * dt**2 * relative_acceleration
        velocity = velocity_predictor + gamma * dt * relative_acceleration
        motion[i] = displacement
    return motion


def building_matrices(floors):
    difference = np.eye(floors) - np.eye(floors, k=-1)
    mass = FLOOR_MASS * np.eye(floors)
    stiffness = STORY_STIFFNESS * difference.T @ difference
    first, second = np.sqrt(eigvalsh(stiffness, mass, subset_by_index=[0, 1]))
    a_mass, a_stiffness = np.linalg.solve(
        [[1 / (2 * first), first / 2], [1 / (2 * second), second / 2]],
        [DAMPING, DAMPING],
    )
    return mass, stiffness, a_mass * mass + a_stiffness * stiffness, first


def significant_duration(time, acceleration):
    cumulative = np.concatenate(([0.0], np.cumsum(
        (acceleration[:-1]**2 + acceleration[1:]**2) * np.diff(time) / 2
    )))
    t5, t75 = np.interp([0.05, 0.75], cumulative / cumulative[-1], time)
    return t75 - t5


def response_case(floors, acceleration, solver_time, display_time):
    mass, stiffness, damping, omega = building_matrices(floors)
    motion = integrate(acceleration, mass, stiffness, damping)
    story_motion = np.diff(motion, axis=1, prepend=0.0)
    story_magnitudes = np.abs(story_motion)
    peak_sample, peak_story = np.unravel_index(story_magnitudes.argmax(), story_motion.shape)

    sdof_motion = integrate(acceleration, np.ones((1, 1)), np.array([[omega**2]]),
                            np.array([[2 * DAMPING * omega]]))
    display_motion = np.column_stack(
        [np.interp(display_time, solver_time, column) for column in motion.T]
    )
    return {
        "t1": round(float(2 * np.pi / omega), 5),
        "sa": round(float(np.max(np.abs(sdof_motion)) * omega**2 / G), 6),
        "history": np.round(display_motion, 6).tolist(),
        "idr": np.round(np.max(story_magnitudes, axis=0) * 100 / FLOOR_HEIGHT, 6).tolist(),
        "roofMm": round(float(np.max(np.abs(motion[:, -1])) * 1000), 4),
        "peakAt": round(float(solver_time[peak_sample]), 3),
        "peakFloor": int(peak_story + 1),
    }


def generate():
    data = {"basePga": BASE_PGA, "dt": DISPLAY_DT, "storyHeight": FLOOR_HEIGHT,
            "damping": DAMPING, "floorMass": FLOOR_MASS, "storyK": STORY_STIFFNESS, "waves": {}}
    for key, label, description, duration in WAVES:
        record_time = time_axis(duration, RECORD_DT)
        solver_time = time_axis(duration, SOLVER_DT)
        display_time = time_axis(duration, DISPLAY_DT)
        acceleration = ground_motion(key, record_time, duration)
        acceleration_mps = np.interp(solver_time, record_time, acceleration) * G
        data["waves"][key] = {
            "label": label, "description": description, "duration": duration,
            "acc": np.round(np.interp(display_time, record_time, acceleration), 6).tolist(),
            "d75": round(float(significant_duration(record_time, acceleration)), 3),
            "buildings": {
                floors: response_case(floors, acceleration_mps, solver_time, display_time)
                for floors in range(3, 13)
            },
        }
    return data


if __name__ == "__main__":
    target = Path(__file__).resolve().parents[1] / "src" / "scenarios.json"
    target.write_text(json.dumps(generate(), ensure_ascii=False, separators=(",", ":")) + "\n",
                      encoding="utf-8")
    print("Generated 30 elastic reference cases from synthetic inputs.")
