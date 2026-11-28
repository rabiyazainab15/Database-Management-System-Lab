CREATE DATABASE CompanyDB;
USE CompanyDB;
CREATE TABLE Employee (
    EmployeeID INT PRIMARY KEY,
    EmployeeName VARCHAR(100),
    Department VARCHAR(50),
    Email VARCHAR(100),
    Salary DECIMAL(10,2)
);
INSERT INTO Employee (EmployeeID, EmployeeName, Department, Email, Salary)
VALUES
(1, 'Ayesha Khan', 'CS', 'ayesha@gmail.com', 50000),
(2, 'Rabia Ahmed', 'SE', 'rabia@gmail.com', 60000),
(3, 'Iqra Ali', 'CS', 'iqra@gmail.com', 55000),
(4, 'Hira Malik', 'IT', 'hira@gmail.com', 65000),
(5, 'Fatima Noor', 'SE', 'fatima@gmail.com', 70000),
(6, 'Sana Khan', 'IT', 'sana@gmail.com', 58000);
SELECT * FROM Employee;
CREATE INDEX idx_salary
ON Employee(Salary);
CREATE UNIQUE INDEX idx_email
ON Employee(Email);
CREATE INDEX idx_department_salary
ON Employee(Department, Salary);
SHOW INDEXES FROM Employee;
DROP INDEX idx_salary
ON Employee;
SHOW INDEX FROM Employee;

