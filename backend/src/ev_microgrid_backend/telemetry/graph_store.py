"""Neo4j persistence for the current digital-twin property graph."""

from __future__ import annotations

import os

import networkx as nx
from neo4j import GraphDatabase


TWIN_ID = "SOFIE"
NODE_LABELS = {
    "site": "Site",
    "solar": "Solar",
    "wind": "Wind",
    "grid": "Grid",
    "battery": "Battery",
    "bus": "Bus",
    "charger": "Charger",
    "telemetry_sample": "TelemetrySample",
    "alert": "Alert",
}
RELATION_TYPES = ("HAS_ASSET", "CONNECTED_TO", "OBSERVED_IN", "HAS_SAMPLE", "RAISED")


class Neo4jGraphStore:
    def __init__(self, uri: str, user: str, password: str, database: str = "neo4j"):
        self.driver = GraphDatabase.driver(uri, auth=(user, password))
        self.database = database

    def verify_connectivity(self) -> None:
        self.driver.verify_connectivity()

    @classmethod
    def from_environment(cls) -> Neo4jGraphStore | None:
        uri = os.environ.get("TWIN_NEO4J_URI")
        if not uri:
            return None
        password = os.environ.get("TWIN_NEO4J_PASSWORD")
        if not password:
            raise ValueError("TWIN_NEO4J_PASSWORD is required when TWIN_NEO4J_URI is set")
        return cls(uri, os.environ.get("TWIN_NEO4J_USER", "neo4j"), password,
                   os.environ.get("TWIN_NEO4J_DATABASE", "neo4j"))

    @staticmethod
    def _replace(tx, nodes: list[dict], edges: list[dict]) -> None:
        tx.run("MATCH (n:TwinNode {twin_id: $twin_id}) DETACH DELETE n", twin_id=TWIN_ID).consume()
        for kind, label in NODE_LABELS.items():
            rows = [{**node, "twin_id": TWIN_ID} for node in nodes if node["kind"] == kind]
            if rows:
                tx.run(f"UNWIND $rows AS row CREATE (n:TwinNode:{label}) SET n = row", rows=rows).consume()
        for relation in RELATION_TYPES:
            rows = [edge for edge in edges if edge["relation"] == relation]
            if rows:
                tx.run(
                    f"UNWIND $rows AS row "
                    "MATCH (a:TwinNode {twin_id: $twin_id, id: row.source}) "
                    "MATCH (b:TwinNode {twin_id: $twin_id, id: row.target}) "
                    f"CREATE (a)-[:{relation}]->(b)",
                    rows=rows, twin_id=TWIN_ID,
                ).consume()

    def replace(self, graph: nx.DiGraph) -> None:
        nodes = [{"id": node_id, **properties} for node_id, properties in graph.nodes(data=True)]
        edges = [{"source": source, "target": target, **properties}
                 for source, target, properties in graph.edges(data=True)]
        if any(node.get("kind") not in NODE_LABELS for node in nodes):
            raise ValueError("graph contains an unknown node kind")
        if any(edge.get("relation") not in RELATION_TYPES for edge in edges):
            raise ValueError("graph contains an unknown relation type")
        with self.driver.session(database=self.database) as session:
            session.execute_write(self._replace, nodes, edges)

    @staticmethod
    def _read(tx) -> dict:
        nodes = [dict(record["properties"]) for record in tx.run(
            "MATCH (n:TwinNode {twin_id: $twin_id}) RETURN properties(n) AS properties ORDER BY n.id",
            twin_id=TWIN_ID,
        )]
        edges = [dict(record) for record in tx.run(
            "MATCH (a:TwinNode {twin_id: $twin_id})-[r]->(b:TwinNode {twin_id: $twin_id}) "
            "RETURN a.id AS source, b.id AS target, type(r) AS relation "
            "ORDER BY source, target, relation",
            twin_id=TWIN_ID,
        )]
        for node in nodes:
            node.pop("twin_id", None)
        return {"mode": "simulated_live_stream", "store": "Neo4j", "nodes": nodes, "edges": edges}

    def status(self) -> dict:
        with self.driver.session(database=self.database) as session:
            return session.execute_read(self._read)

    def close(self) -> None:
        self.driver.close()
