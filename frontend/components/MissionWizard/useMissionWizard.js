"use client";

import { useCallback, useEffect, useState } from "react";
import { useMission } from "@/lib/hooks/useMission";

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
  const [step, setStep] = useState("choose");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [goal, setGoal] = useState("");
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
      const created = await startMission({ name, description, goal });
      setMission(created);
      setStep("join");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [startMission, name, description, goal]);

  return {
    step,
    setStep,
    name,
    setName,
    description,
    setDescription,
    goal,
    setGoal,
    mission,
    actors,
    past,
    busy,
    error,
    create,
    loadPast,
  };
}
