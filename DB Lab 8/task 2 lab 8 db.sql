CREATE DATABASE SubQueryDB;
USE SubQueryDB;
CREATE TABLE Employee (
    EmployeeID INT PRIMARY KEY,
    EmployeeName VARCHAR(50),
    Department VARCHAR(50),
    Salary DECIMAL(10,2)
);
INSERT INTO Employee VALUES
(101, 'Ali', 'IT', 120000),
(102, 'Sara', 'HR', 45000),
(103, 'Ahmed', 'IT', 90000),
(104, 'Ayesha', 'Finance', 75000),
(105, 'Usman', 'HR', 60000),
(106, 'Fatima', 'Finance', 110000),
(107, 'Hassan', 'IT', 40000),
(108, 'Zainab', 'HR', 80000);
SELECT *
FROM Employee
WHERE Salary > (
    SELECT AVG(Salary)
    FROM Employee
);
SELECT *
FROM Employee
WHERE Salary = (
    SELECT MAX(Salary)
    FROM Employee
);
SELECT MIN(Salary)
FROM Employee
WHERE Department = 'IT';
UPDATE Employee
SET Salary = 35000
WHERE EmployeeID = 107;
SELECT *
FROM Employee
WHERE Department IN (
    SELECT Department
    FROM Employee
    WHERE Salary > 100000
);
SELECT DISTINCT E1.Department
FROM Employee E1
WHERE EXISTS (
    SELECT 1
    FROM Employee E2
    WHERE E2.Department = E1.Department
      AND E2.Salary < 50000
);

SELECT *
FROM Employee
WHERE Salary = (
    SELECT MIN(Salary)
    FROM Employee
);