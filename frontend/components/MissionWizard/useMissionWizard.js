"use client";

import { useCallback, useEffect, useState } from "react";
import { useFeatures } from "@/lib/hooks/useFeatures";
import { useMission } from "@/lib/hooks/useMission";
import { commandLocation } from "@/lib/hooks/useCommandLocation";
import { deviceStarts } from "@/lib/deviceStart";

// Drives the start-a-mission flow:
//
//   choose  → start a new one, or load a past one
//   details → name / description / goal
//   join    → show the mesh-join QR; the actor list fills as devices check in
//   load    → pick a completed mission to replay
//
// Creating the mission first (at the end of `details`) is deliberate: the
// recorder starts as soon as the mission exists, so devices that pair during
// the `join` step are captured from their very first position.
const ACTOR_POLL_MS = 3000;

export function useMissionWizard() {
  const { startMission } = useMission();
  const features = useFeatures();
  const canSimulate = features?.simulate === true;
  // Ask for the location as soon as the wizard opens, so the answer is usually
  // in hand by the time the form is filled in.
  useEffect(() => {
    commandLocation().catch(() => {});
  }, []);
  const [step, setStep] = useState("choose");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [goal, setGoal] = useState("");
  // Simulated is the default wherever the deployment can drive emulated devices,
  // which is the internal one. Everywhere else the choice is hidden and this
  // stays "real", matching the backend's default.
  const [mode, setMode] = useState("real");
  useEffect(() => {
    if (canSimulate) setMode("simulated");
  }, [canSimulate]);
  const [mission, setMission] = useState(null);
  const [actors, setActors] = useState([]);
  const [past, setPast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const loadPast = useCallback(async () => {
    try {
      const res = await fetch("/api/missions?status=completed", { cache: "no-store" });
      setPast(res.ok ? await res.json() : []);
    } catch {
      setPast([]);
    }
  }, []);

  useEffect(() => {
    if (step === "load") loadPast();
  }, [step, loadPast]);

  // Poll the freshly created mission so the join step shows devices arriving.
  useEffect(() => {
    if (step !== "join" || !mission?._id) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/missions/${mission._id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setActors(data.actors ?? []);
      } catch {
        /* transient — keep the list we have */
      }
    };
    poll();
    const id = setInterval(poll, ACTOR_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [step, mission?._id]);

  const create = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      // Simulated devices are placed by the backend before they are shown, so
      // it has to be told where when the mission is created.
      const deviceStartsAt =
        mode === "simulated"
          ? deviceStarts(features?.simulateDevices ?? [], await commandLocation())
          : undefined;
      const created = await startMission({ name, description, goal, mode, deviceStarts: deviceStartsAt });
      setMission(created);
      setStep("join");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [startMission, name, description, goal, mode, features]);

  return {
    step,
    setStep,
    name,
    setName,
    description,
    setDescription,
    goal,
    setGoal,
    mode,
    setMode,
    mission,
    actors,
    past,
    busy,
    error,
    create,
    loadPast,
  };
}
