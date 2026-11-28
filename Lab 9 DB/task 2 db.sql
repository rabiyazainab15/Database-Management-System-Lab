CREATE DATABASE ViewLabDB;
USE ViewLabDB;
CREATE TABLE Employee (
    EmployeeID INT PRIMARY KEY,
    EmployeeName VARCHAR(50),
    Department VARCHAR(50),
    Salary INT
);
INSERT INTO Employee VALUES
(1, 'Ahmed', 'IT', 95000),
(2, 'Sara', 'HR', 65000),
(3, 'Ali', 'Finance', 75000),
(4, 'Ayesha', 'IT', 90000),
(5, 'Hassan', 'HR', 55000),
(6, 'Zain', 'Finance', 85000),
(7, 'Hina', 'IT', 70000),
(8, 'Usman', 'Finance', 92000);
SELECT * FROM Employee;
CREATE VIEW EmployeeBasicInfo AS
SELECT EmployeeID, EmployeeName, Department
FROM Employee;
CREATE VIEW HighSalaryEmployees AS
SELECT EmployeeID, EmployeeName, Department, Salary
FROM Employee
WHERE Salary > 80000;
SELECT * FROM HighSalaryEmployees;
CREATE VIEW DepartmentEmployees AS
SELECT EmployeeID, EmployeeName, Department, Salary
FROM Employee
WHERE Department = 'IT';
SELECT * FROM DepartmentEmployees;
CREATE OR REPLACE VIEW EmployeeBasicInfo AS
SELECT EmployeeID, EmployeeName, Department, Salary
FROM Employee;
SELECT * FROM EmployeeBasicInfo;
CREATE VIEW EmployeeSalaryView AS
SELECT EmployeeID, EmployeeName, Salary
FROM Employee;
UPDATE EmployeeSalaryView
SET Salary = 100000
WHERE EmployeeID = 1;
SELECT * FROM EmployeeSalaryView;
SELECT * FROM Employee;
CREATE VIEW DepartmentAverageSalary AS
SELECT Department, AVG(Salary) AS AverageSalary
FROM Employee
GROUP BY Department;
SELECT * FROM DepartmentAverageSalary;
SHOW CREATE VIEW EmployeeBasicInfo;
DROP VIEW IF EXISTS DepartmentEmployees;
SELECT * FROM Employee;



