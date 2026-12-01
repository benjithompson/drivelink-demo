-- One database and one owner role per service. A service can read only its own database.
-- Platform Engineering owns this file. A team asks for a new database with a pull request.
CREATE ROLE identity_svc LOGIN PASSWORD 'identity_svc';
CREATE DATABASE identity OWNER identity_svc;
CREATE ROLE vehicle_svc LOGIN PASSWORD 'vehicle_svc';
CREATE DATABASE vehicle OWNER vehicle_svc;
CREATE ROLE aftersales_svc LOGIN PASSWORD 'aftersales_svc';
CREATE DATABASE aftersales OWNER aftersales_svc;
CREATE ROLE tdm_svc LOGIN PASSWORD 'tdm_svc';
CREATE DATABASE tdm OWNER tdm_svc;
REVOKE CONNECT ON DATABASE identity, vehicle, aftersales, tdm FROM PUBLIC;
