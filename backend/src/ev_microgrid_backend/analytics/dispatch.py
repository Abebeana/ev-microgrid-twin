"""Mixed-integer AC-bus dispatch with explicit battery and grid operating modes."""

from __future__ import annotations

from fastapi import HTTPException


def optimize(
    slots: list[dict],
    *,
    capacity_kwh: float,
    initial_kwh: float,
    max_power_kw: float,
    reserve_kwh: float,
    one_way_efficiency: float,
    step_hours: float,
    unserved_weight: float,
    curtailment_weight: float,
    throughput_weight: float,
) -> dict:
    import pyomo.environ as pyo
    from importlib.metadata import version
    from pyomo.contrib.appsi.solvers.highs import Highs

    model = pyo.ConcreteModel("Hybrid microgrid dispatch")
    model.steps = pyo.RangeSet(0, len(slots) - 1)
    model.charge = pyo.Var(model.steps, domain=pyo.NonNegativeReals)
    model.discharge = pyo.Var(model.steps, domain=pyo.NonNegativeReals)
    model.unserved = pyo.Var(model.steps, domain=pyo.NonNegativeReals)
    model.curtailed = pyo.Var(model.steps, domain=pyo.NonNegativeReals)
    model.imported = pyo.Var(model.steps, domain=pyo.NonNegativeReals)
    model.exported = pyo.Var(model.steps, domain=pyo.NonNegativeReals)
    model.stored = pyo.Var(model.steps, bounds=(reserve_kwh, capacity_kwh))
    model.charging = pyo.Var(model.steps, domain=pyo.Binary)
    model.importing = pyo.Var(model.steps, domain=pyo.Binary)

    def charge_mode(model, step):
        return model.charge[step] <= max_power_kw * model.charging[step]

    def discharge_mode(model, step):
        return model.discharge[step] <= max_power_kw * (1 - model.charging[step])

    def import_mode(model, step):
        return model.imported[step] <= slots[step]["grid_import_limit_kw"] * model.importing[step]

    def export_mode(model, step):
        return model.exported[step] <= slots[step]["grid_export_limit_kw"] * (1 - model.importing[step])

    def power_balance(model, step):
        slot = slots[step]
        renewable = slot["solar_kw"] + slot["wind_kw"]
        return (
            -model.charge[step] + model.discharge[step] + model.unserved[step]
            - model.curtailed[step] + model.imported[step] - model.exported[step]
            == slot["observed_charging_kw"] - renewable
        )

    def energy_balance(model, step):
        previous = initial_kwh if step == 0 else model.stored[step - 1]
        return model.stored[step] == previous + (
            one_way_efficiency * model.charge[step] - model.discharge[step] / one_way_efficiency
        ) * step_hours

    def unserved_limit(model, step):
        return model.unserved[step] <= slots[step]["observed_charging_kw"]

    def curtailment_limit(model, step):
        return model.curtailed[step] <= slots[step]["solar_kw"] + slots[step]["wind_kw"]

    model.charge_mode = pyo.Constraint(model.steps, rule=charge_mode)
    model.discharge_mode = pyo.Constraint(model.steps, rule=discharge_mode)
    model.import_mode = pyo.Constraint(model.steps, rule=import_mode)
    model.export_mode = pyo.Constraint(model.steps, rule=export_mode)
    model.power_balance = pyo.Constraint(model.steps, rule=power_balance)
    model.energy_balance = pyo.Constraint(model.steps, rule=energy_balance)
    model.unserved_limit = pyo.Constraint(model.steps, rule=unserved_limit)
    model.curtailment_limit = pyo.Constraint(model.steps, rule=curtailment_limit)
    model.objective = pyo.Objective(
        expr=sum(
            throughput_weight * (model.charge[step] + model.discharge[step]) * step_hours
            + unserved_weight * model.unserved[step] * step_hours
            + curtailment_weight * model.curtailed[step] * step_hours
            + slots[step]["buy_eur_per_kwh"] * model.imported[step] * step_hours
            - slots[step]["sell_eur_per_kwh"] * model.exported[step] * step_hours
            for step in model.steps
        ),
        sense=pyo.minimize,
    )
    solver = Highs()
    solver.config.load_solution = True
    result = solver.solve(model)
    termination = str(result.termination_condition).lower()
    if termination not in {"optimal", "terminationcondition.optimal"}:
        raise HTTPException(422, f"Advisory MILP could not solve: {result.termination_condition}")

    schedule = []
    for index, slot in enumerate(slots):
        schedule.append({
            **slot,
            "battery_charge_kw": round(float(pyo.value(model.charge[index])), 4),
            "battery_discharge_kw": round(float(pyo.value(model.discharge[index])), 4),
            "unserved_ev_kw": round(float(pyo.value(model.unserved[index])), 4),
            "curtailed_renewable_kw": round(float(pyo.value(model.curtailed[index])), 4),
            "curtailed_pv_kw": round(float(pyo.value(model.curtailed[index])), 4),
            "grid_import_kw": round(float(pyo.value(model.imported[index])), 4),
            "grid_export_kw": round(float(pyo.value(model.exported[index])), 4),
            "ending_soc_pct": round(float(pyo.value(model.stored[index]) / capacity_kwh * 100), 3),
            "battery_mode": "charge" if round(float(pyo.value(model.charging[index]))) else "discharge_or_idle",
            "grid_mode": "import" if round(float(pyo.value(model.importing[index]))) else "export_or_idle",
        })
    return {
        "schedule": schedule,
        "optimization": {
            "model": "Pyomo mixed-integer linear program",
            "solver": "HiGHS",
            "model_version": version("pyomo"),
            "solver_version": version("highspy"),
            "termination_condition": "optimal",
            "decision_variables_per_interval": 9,
            "constraints": [
                "AC power balance",
                "Battery state-of-energy dynamics and reserve",
                "Mutually exclusive battery charge/discharge",
                "Mutually exclusive grid import/export",
                "Configured inverter and grid limits",
            ],
        },
    }
