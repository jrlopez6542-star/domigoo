-- ORDEN 061 (1/2): ampliar enum VehicleType con BICYCLE y ELECTRIC en su propia transacción.
-- PostgreSQL no permite usar valores recién agregados a un enum en la misma transacción.
ALTER TYPE "VehicleType" ADD VALUE IF NOT EXISTS 'BICYCLE';
ALTER TYPE "VehicleType" ADD VALUE IF NOT EXISTS 'ELECTRIC';
