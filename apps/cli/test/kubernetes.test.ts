import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { z } from "zod";
import { parseWorkerFlags } from "../src/worker.ts";

const MANIFEST = fileURLToPath(new URL("../deploy/kubernetes/worker.yaml", import.meta.url));

// The Kubernetes fields the manifest uses, typed as the API defines them (apps/v1 Deployment,
// v1 Service). Strict: a misspelt or misplaced key fails here instead of at `kubectl apply`.
const Labels = z.record(z.string(), z.string());
const Meta = z.strictObject({ name: z.string(), labels: Labels });
const PortRef = z.union([
  z.number().int().min(1).max(65_535),
  z.string().regex(/^[a-z0-9-]{1,15}$/),
]);
const Quantity = z.string().regex(/^\d+(\.\d+)?(m|Ki|Mi|Gi|Ti)?$/);
const Resources = z.strictObject({ cpu: Quantity.optional(), memory: Quantity.optional() });

const Container = z.strictObject({
  name: z.string(),
  image: z.string(),
  imagePullPolicy: z.enum(["Always", "IfNotPresent", "Never"]),
  args: z.array(z.string()),
  ports: z.array(
    z.strictObject({
      name: z.string(),
      containerPort: z.number().int().min(1).max(65_535),
      protocol: z.enum(["TCP", "UDP", "SCTP"]),
    }),
  ),
  readinessProbe: z.strictObject({
    tcpSocket: z.strictObject({ port: PortRef }),
    periodSeconds: z.number().int().positive(),
  }),
  resources: z.strictObject({ requests: Resources, limits: Resources }),
  securityContext: z.strictObject({
    allowPrivilegeEscalation: z.literal(false),
    readOnlyRootFilesystem: z.literal(true),
    capabilities: z.strictObject({ drop: z.tuple([z.literal("ALL")]) }),
  }),
  volumeMounts: z.array(
    z.strictObject({ name: z.string(), mountPath: z.string(), readOnly: z.literal(true) }),
  ),
});

const Deployment = z.strictObject({
  apiVersion: z.literal("apps/v1"),
  kind: z.literal("Deployment"),
  metadata: Meta,
  spec: z.strictObject({
    replicas: z.number().int().positive(),
    selector: z.strictObject({ matchLabels: Labels }),
    template: z.strictObject({
      metadata: z.strictObject({ labels: Labels }),
      spec: z.strictObject({
        automountServiceAccountToken: z.literal(false),
        securityContext: z.strictObject({
          runAsNonRoot: z.literal(true),
          runAsUser: z.number().int().positive(),
          runAsGroup: z.number().int().positive(),
          fsGroup: z.number().int().positive(),
          seccompProfile: z.strictObject({ type: z.literal("RuntimeDefault") }),
        }),
        containers: z.tuple([Container]),
        volumes: z.array(
          z.strictObject({
            name: z.string(),
            secret: z.strictObject({
              secretName: z.string(),
              defaultMode: z.number().int().min(0).max(0o777),
            }),
          }),
        ),
      }),
    }),
  }),
});

const Service = z.strictObject({
  apiVersion: z.literal("v1"),
  kind: z.literal("Service"),
  metadata: Meta,
  spec: z.strictObject({
    type: z.enum(["ClusterIP", "NodePort", "LoadBalancer"]),
    selector: Labels,
    ports: z.array(
      z.strictObject({
        name: z.string(),
        port: z.number().int().min(1).max(65_535),
        targetPort: PortRef,
        protocol: z.enum(["TCP", "UDP", "SCTP"]),
      }),
    ),
  }),
});

const Manifest = z.tuple([Deployment, Service]);

const docs = () =>
  parseAllDocuments(readFileSync(MANIFEST, "utf8")).map((d) => {
    expect(d.errors).toEqual([]);
    return d.toJS() as unknown;
  });

describe("the Kubernetes worker manifest", () => {
  it("is a valid Deployment and Service", () => {
    // A leading zero is octal to Kubernetes (YAML 1.1) and decimal to YAML 1.2 tools: never write one.
    expect(readFileSync(MANIFEST, "utf8")).not.toMatch(/:\s+0\d+\s*(#.*)?$/m);
    const parsed = Manifest.safeParse(docs());
    expect(parsed.error?.issues ?? []).toEqual([]);
  });

  it("refuses a misspelt field, so the schema is not just accepting anything", () => {
    const [deployment, service] = docs() as [Record<string, unknown>, unknown];
    const typo = { ...deployment, spec: { ...(deployment.spec as object), replica: 1 } };
    expect(Manifest.safeParse([typo, service]).success).toBe(false);
  });

  it("starts a TLS worker with flags the CLI accepts, on the port the Service sends to", () => {
    const [deployment, service] = Manifest.parse(docs());
    const pod = deployment.spec.template;
    const [container] = pod.spec.containers;
    expect(container.args[0]).toBe("worker");
    const flags = parseWorkerFlags(container.args.slice(1));
    if (!flags.ok) throw new Error(flags.message);
    // TLS and reachable from other pods: never the plaintext loopback channel.
    expect(flags.value.listen).toEqual({
      kind: "tls",
      identityFile: "/keys/worker.identity",
      host: "0.0.0.0",
    });
    const port = container.ports.find((p) => p.name === service.spec.ports[0]?.targetPort);
    expect(port?.containerPort).toBe(flags.value.port);
    expect(container.readinessProbe.tcpSocket.port).toBe(port?.name);
    // The key and identity come from the mounted Secret, readable by the pod's group.
    const mount = container.volumeMounts[0];
    const { listen } = flags.value;
    if (listen.kind !== "tls") throw new Error("not TLS");
    for (const file of [flags.value.keyFile, listen.identityFile]) {
      expect(file.startsWith(`${mount?.mountPath}/`)).toBe(true);
    }
    expect(pod.spec.volumes[0]?.secret.defaultMode).toBe(0o440);
    expect(pod.spec.securityContext.fsGroup).toBe(pod.spec.securityContext.runAsGroup);
    // Every selector matches the pod.
    expect(pod.metadata.labels).toMatchObject(deployment.spec.selector.matchLabels);
    expect(pod.metadata.labels).toMatchObject(service.spec.selector);
    expect(Number(container.resources.requests.cpu)).toBe(flags.value.threads);
  });
});
