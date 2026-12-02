
-- =====================================================================
--  HISTORY GENERATOR (copied into seed.sql by scripts/generate-seed.js)
--
--  Simulates every day of trading with the REAL stored procedures, so all
--  rules hold: restock orders -> deliveries (GRN) -> batches, bills at 3
--  counters (FEFO, promotions, points), returns, cash-up at shift close,
--  expiry write-offs, damage, monthly stock counts, supplier payments,
--  monthly expenses, points expiry and a mid-year price rise.
-- =====================================================================
DROP PROCEDURE IF EXISTS sp_seed_receive;
DROP PROCEDURE IF EXISTS sp_seed_restock;
DROP PROCEDURE IF EXISTS sp_seed_day;
DROP PROCEDURE IF EXISTS sp_seed_history;

DELIMITER $$

-- Deliveries due today: some arrive short, a few items are rejected
CREATE PROCEDURE sp_seed_receive(IN p_day DATE)
BEGIN
  DECLARE v_po   INT;
  DECLARE v_json JSON;
  DECLARE v_grn  INT;
  receive_loop: LOOP
    SET v_po = (SELECT MIN(po_id) FROM hist_queue WHERE receive_on <= p_day);
    IF v_po IS NULL THEN LEAVE receive_loop; END IF;

    DELETE FROM hist_grn;
    INSERT INTO hist_grn (po_line_id, qty_received, life)
    SELECT pl.po_line_id,
           IF(RAND() < 0.06 AND pl.qty_ordered >= 3, FLOOR(pl.qty_ordered * 0.8), pl.qty_ordered),
           h.life
    FROM po_lines pl
    JOIN product_units u ON u.product_unit_id = pl.product_unit_id
    JOIN hist_products h ON h.product_id = u.product_id
    WHERE pl.po_id = v_po;
    UPDATE hist_grn
    SET qty_accepted = IF(RAND() < 0.05 AND qty_received >= 3,
                          qty_received - GREATEST(1, FLOOR(qty_received * 0.05)), qty_received);

    SELECT JSON_ARRAYAGG(JSON_OBJECT(
             'po_line_id', po_line_id,
             'qty_received', qty_received,
             'qty_accepted', qty_accepted,
             'rejection_reason', IF(qty_accepted < qty_received, 'Damaged in transit', NULL),
             'expiry_date', IF(life IS NULL, NULL,
                               DATE_FORMAT(p_day + INTERVAL GREATEST(1, ROUND(life * (0.85 + RAND() * 0.15))) DAY, '%Y-%m-%d'))))
      INTO v_json FROM hist_grn;

    CALL sp_receive_grn(v_po, 2, CONCAT('INV-', v_po), v_json,
                        p_day + INTERVAL (420 + FLOOR(RAND() * 100)) MINUTE, v_grn);
    -- the manager closes a short delivery: the rest will not come (EC-08)
    UPDATE purchase_orders SET status = 'CLOSED' WHERE po_id = v_po AND status = 'PARTIAL';
    DELETE FROM hist_queue WHERE po_id = v_po;
  END LOOP;
END$$

-- End of day: order everything at or below its reorder level, one PO per supplier.
-- p_opening = TRUE fills every product to its target from the cheapest supplier.
CREATE PROCEDURE sp_seed_restock(IN p_day DATE, IN p_opening BOOLEAN)
BEGIN
  DECLARE v_sup  INT DEFAULT 0;
  DECLARE v_json JSON;
  DECLARE v_po   INT;
  DECLARE v_lead INT;
  DECLARE v_late INT;

  DELETE FROM hist_need;
  INSERT INTO hist_need (product_id, need_base)
  SELECT p.product_id, p.target_stock - COALESCE(s.qty, 0) - COALESCE(o.on_order_qty, 0)
  FROM products p
  JOIN hist_products h ON h.product_id = p.product_id AND h.weight > 0
  LEFT JOIN (SELECT product_id, SUM(qty_remaining) AS qty FROM batches
             WHERE qty_remaining > 0 AND (expiry_date IS NULL OR expiry_date > p_day)
             GROUP BY product_id) s ON s.product_id = p.product_id
  LEFT JOIN v_on_order o ON o.product_id = p.product_id
  WHERE p_opening OR COALESCE(s.qty, 0) + COALESCE(o.on_order_qty, 0) <= p.reorder_level;

  -- usually the cheaper supplier, sometimes another one
  UPDATE hist_need n
  SET n.supplier_id = (SELECT sp.supplier_id
                       FROM supplier_products sp
                       JOIN product_units u ON u.product_unit_id = sp.purchase_unit_id
                       WHERE sp.product_id = n.product_id
                       ORDER BY sp.unit_cost / u.conversion_factor * (1 + IF(p_opening, 0, RAND() * 0.15))
                       LIMIT 1);
  UPDATE hist_need n
  JOIN supplier_products sp ON sp.supplier_id = n.supplier_id AND sp.product_id = n.product_id
  JOIN product_units u      ON u.product_unit_id = sp.purchase_unit_id
  SET n.unit_id = sp.purchase_unit_id,
      n.qty     = GREATEST(CEIL(n.need_base / u.conversion_factor), sp.min_order_qty);

  supplier_loop: LOOP
    SET v_sup = (SELECT MIN(supplier_id) FROM hist_need WHERE supplier_id > v_sup);
    IF v_sup IS NULL THEN LEAVE supplier_loop; END IF;
    SELECT JSON_ARRAYAGG(JSON_OBJECT('product_unit_id', unit_id, 'qty', qty)) INTO v_json
    FROM hist_need WHERE supplier_id = v_sup;
    SELECT s.lead_time_days, IF(p_opening OR RAND() * 100 >= h.late_pct, 0, 1 + FLOOR(RAND() * 2))
      INTO v_lead, v_late
    FROM suppliers s JOIN hist_suppliers h ON h.supplier_id = s.supplier_id
    WHERE s.supplier_id = v_sup;
    IF p_opening THEN
      CALL sp_create_po(v_sup, 2, v_json, p_day - INTERVAL v_lead DAY, v_po);
      INSERT INTO hist_queue (po_id, receive_on) VALUES (v_po, p_day);
    ELSE
      CALL sp_create_po(v_sup, 2, v_json, p_day, v_po);
      INSERT INTO hist_queue (po_id, receive_on) VALUES (v_po, p_day + INTERVAL (v_lead + v_late) DAY);
    END IF;
  END LOOP;
END$$

-- One full trading day
CREATE PROCEDURE sp_seed_day(IN p_day DATE, IN p_day_no INT)
BEGIN
  DECLARE v_dow     INT DEFAULT DAYOFWEEK(p_day);
  DECLARE v_ram     BOOLEAN;
  DECLARE v_eid     BOOLEAN;
  DECLARE v_sum     BOOLEAN;
  DECLARE v_win     BOOLEAN;
  DECLARE v_bills   INT;
  DECLARE v_b       INT DEFAULT 1;
  DECLARE v_lines   INT;
  DECLARE v_l       INT;
  DECLARE v_wtotal  DOUBLE;
  DECLARE v_r       DOUBLE;
  DECLARE v_prod    INT;
  DECLARE v_unit    INT;
  DECLARE v_qmin    DECIMAL(12,3);
  DECLARE v_qmax    DECIMAL(12,3);
  DECLARE v_step    DECIMAL(12,3);
  DECLARE v_qty     DECIMAL(14,3);
  DECLARE v_price   DECIMAL(12,2);
  DECLARE v_json    JSON;
  DECLARE v_pay     JSON;
  DECLARE v_method  VARCHAR(20);
  DECLARE v_counter INT;
  DECLARE v_shift   INT;
  DECLARE v_cashier INT;
  DECLARE v_cust    INT;
  DECLARE v_redeem  INT;
  DECLARE v_avail   INT;
  DECLARE v_time    DATETIME;
  DECLARE v_sale    INT;
  DECLARE v_bill    VARCHAR(24);
  DECLARE v_ret     INT;
  DECLARE v_retid   INT;
  DECLARE v_sl      INT;
  DECLARE v_exp     DECIMAL(12,2);
  DECLARE v_counted DECIMAL(12,2);
  DECLARE v_batch   INT;
  DECLARE v_count   INT;
  DECLARE v_c       INT;

  SET v_ram = EXISTS (SELECT 1 FROM seasonal_events WHERE name = 'Ramadan' AND p_day BETWEEN start_date AND end_date);
  SET v_eid = EXISTS (SELECT 1 FROM seasonal_events WHERE name LIKE 'Eid%' AND p_day BETWEEN start_date AND end_date);
  SET v_sum = EXISTS (SELECT 1 FROM seasonal_events WHERE name = 'Summer' AND p_day BETWEEN start_date AND end_date);
  SET v_win = EXISTS (SELECT 1 FROM seasonal_events WHERE name = 'Winter' AND p_day BETWEEN start_date AND end_date);

  -- Mid-year price rise (shows price history, EC-06/07)
  IF p_day_no = 180 THEN
    BEGIN
      DECLARE v_pu  INT DEFAULT 0;
      DECLARE v_pct DECIMAL(5,2);
      price_loop: LOOP
        SET v_pu = (SELECT MIN(product_unit_id) FROM hist_price_changes WHERE product_unit_id > v_pu);
        IF v_pu IS NULL THEN LEAVE price_loop; END IF;
        SELECT pct INTO v_pct FROM hist_price_changes WHERE product_unit_id = v_pu;
        SELECT price INTO v_price FROM unit_prices WHERE product_unit_id = v_pu AND end_date IS NULL;
        UPDATE product_units SET printed_price = CEIL(printed_price * (1 + v_pct / 100) / 10) * 10
        WHERE product_unit_id = v_pu AND printed_price IS NOT NULL;
        CALL sp_set_price(v_pu, CEIL(v_price * (1 + v_pct / 100) / 10) * 10, p_day, 1);
      END LOOP;
    END;
  END IF;

  CALL sp_seed_receive(p_day);

  -- Open three shifts; cashiers rotate between counters
  INSERT INTO shifts (cashier_id, counter_id, opened_at, opening_cash) VALUES
    (3 + MOD(p_day_no, 3),     1, p_day + INTERVAL 9 HOUR, 5000),
    (3 + MOD(p_day_no + 1, 3), 2, p_day + INTERVAL 9 HOUR, 5000),
    (3 + MOD(p_day_no + 2, 3), 3, p_day + INTERVAL 9 HOUR, 5000);
  DELETE FROM hist_shifts;
  INSERT INTO hist_shifts (counter_id, shift_id) SELECT counter_id, shift_id FROM shifts WHERE closed_at IS NULL;

  -- Product popularity for today (seasons change it)
  DELETE FROM hist_weights;
  INSERT INTO hist_weights (product_id, cum)
  SELECT product_id, SUM(w) OVER (ORDER BY product_id)
  FROM (SELECT product_id,
               weight * IF(v_ram, ramadan, 1) * IF(v_eid, eid, 1) * IF(v_sum, summer, 1) * IF(v_win, winter, 1) AS w
        FROM hist_products WHERE weight > 0) t;
  SELECT MAX(cum) INTO v_wtotal FROM hist_weights;

  -- Number of bills: busier at weekends, in Ramadan and at Eid
  SET v_bills = ROUND(54 * ELT(v_dow, 1.25, 0.9, 0.9, 0.95, 1.0, 1.1, 1.3)
                     * IF(v_ram, 1.15, 1) * IF(v_eid, 1.35, 1) * (0.85 + RAND() * 0.3));

  WHILE v_b <= v_bills DO
    SET v_lines = 1 + FLOOR(RAND() * 7);
    SET v_json = JSON_ARRAY();
    SET v_l = 1;
    WHILE v_l <= v_lines DO
      SET v_r = RAND() * v_wtotal;
      SELECT product_id INTO v_prod FROM hist_weights WHERE cum >= v_r ORDER BY cum LIMIT 1;
      SET v_r = RAND();
      SELECT product_unit_id, qty_min, qty_max, step INTO v_unit, v_qmin, v_qmax, v_step
      FROM hist_units WHERE product_id = v_prod AND cum_share >= v_r ORDER BY cum_share LIMIT 1;
      SET v_qty = v_qmin + FLOOR(RAND() * ((v_qmax - v_qmin) / v_step + 1)) * v_step;
      IF v_l = 1 AND RAND() < 0.006 THEN
        -- a rare extra discount, approved by the manager
        SELECT price INTO v_price FROM unit_prices
        WHERE product_unit_id = v_unit AND start_date <= p_day AND (end_date IS NULL OR end_date >= p_day);
        SET v_json = JSON_ARRAY_APPEND(v_json, '$', JSON_OBJECT('product_unit_id', v_unit, 'quantity', v_qty,
                       'manual_discount', ROUND(v_price * v_qty * (0.04 + RAND() * 0.12), 2), 'discount_approved_by', 2));
      ELSE
        SET v_json = JSON_ARRAY_APPEND(v_json, '$', JSON_OBJECT('product_unit_id', v_unit, 'quantity', v_qty));
      END IF;
      SET v_l = v_l + 1;
    END WHILE;

    SET v_r = RAND();
    SET v_method = CASE WHEN v_r < 0.60 THEN 'CASH' WHEN v_r < 0.80 THEN 'CARD' WHEN v_r < 0.90 THEN 'JAZZCASH'
                        WHEN v_r < 0.97 THEN 'EASYPAISA' ELSE 'SPLIT' END;
    IF v_method = 'CASH' THEN
      SET v_pay = JSON_ARRAY(JSON_OBJECT('method', 'CASH'));
    ELSEIF v_method = 'SPLIT' THEN
      SET v_pay = JSON_ARRAY(JSON_OBJECT('method', 'CASH', 'amount', 100),
                             JSON_OBJECT('method', 'CARD', 'reference_no', CONCAT('CARD-', UUID_SHORT())));
    ELSE
      SET v_pay = JSON_ARRAY(JSON_OBJECT('method', v_method, 'reference_no', CONCAT(v_method, '-', UUID_SHORT())));
    END IF;

    SET v_cust = NULL, v_redeem = 0;
    IF RAND() < 0.32 THEN
      SET v_cust = 1 + FLOOR(RAND() * 80);
      IF RAND() < 0.12 THEN
        SELECT COALESCE(SUM(points_remaining), 0) INTO v_avail FROM loyalty_point_lots
        WHERE customer_id = v_cust AND expires_on >= p_day;
        IF v_avail >= 50 THEN SET v_redeem = LEAST(v_avail, 50 + FLOOR(RAND() * 50)); END IF;
      END IF;
    END IF;

    SET v_counter = 1 + FLOOR(RAND() * 3);
    SELECT shift_id INTO v_shift FROM hist_shifts WHERE counter_id = v_counter;
    SET v_time = p_day + INTERVAL (9 * 3600 + 300 + FLOOR(RAND() * 46000)) SECOND;
    BEGIN
      DECLARE CONTINUE HANDLER FOR SQLEXCEPTION
      BEGIN
        GET DIAGNOSTICS CONDITION 1 @seed_err = MESSAGE_TEXT;
        SET @seed_failed = @seed_failed + 1;
        INSERT INTO hist_errors (msg) VALUES (LEFT(@seed_err, 60)) ON DUPLICATE KEY UPDATE n = n + 1;
      END;
      CALL sp_checkout(v_shift, v_cust, v_json, v_pay, v_redeem, v_time, v_sale, v_bill);
    END;
    SET v_b = v_b + 1;
  END WHILE;

  -- About 1% of recent bills come back
  SET v_ret = ROUND(v_bills * 0.012 * (0.5 + RAND()));
  WHILE v_ret > 0 DO
    SET v_sl = NULL;
    SELECT sl.sale_line_id, sl.sale_id, IF(p.is_loose, sl.quantity, 1) INTO v_sl, v_sale, v_qty
    FROM sale_lines sl
    JOIN sales s         ON s.sale_id = sl.sale_id
    JOIN product_units u ON u.product_unit_id = sl.product_unit_id
    JOIN products p      ON p.product_id = u.product_id
    WHERE s.status = 'COMPLETED' AND s.completed_at >= p_day - INTERVAL 3 DAY AND s.completed_at < p_day
    ORDER BY RAND() LIMIT 1;
    IF v_sl IS NOT NULL THEN
      SET v_counter = 1 + FLOOR(RAND() * 3);
      SELECT h.shift_id, s.cashier_id INTO v_shift, v_cashier
      FROM hist_shifts h JOIN shifts s ON s.shift_id = h.shift_id WHERE h.counter_id = v_counter;
      BEGIN
        DECLARE CONTINUE HANDLER FOR SQLEXCEPTION SET @seed_failed_returns = @seed_failed_returns + 1;
        CALL sp_process_return(v_sale, v_shift, v_cashier, 'Customer return',
             JSON_ARRAY(JSON_OBJECT('sale_line_id', v_sl, 'quantity', v_qty,
                                    'condition', IF(RAND() < 0.75, 'RESELLABLE', 'DAMAGED'))),
             'CASH', NULL, 2, p_day + INTERVAL (36000 + FLOOR(RAND() * 39000)) SECOND, v_retid);
      END;
    END IF;
    SET v_ret = v_ret - 1;
  END WHILE;

  -- Cash-up: most drawers match, a few are short or over (EC-12)
  SET v_c = 1;
  WHILE v_c <= 3 DO
    SELECT shift_id INTO v_shift FROM hist_shifts WHERE counter_id = v_c;
    SELECT expected_cash INTO v_exp FROM v_shift_summary WHERE shift_id = v_shift;
    SET v_r = RAND();
    SET v_counted = v_exp + CASE WHEN v_r < 0.05 THEN -(50 + FLOOR(RAND() * 45) * 10)
                                 WHEN v_r < 0.08 THEN 10 + FLOOR(RAND() * 19) * 10
                                 ELSE 0 END;
    CALL sp_close_shift(v_shift, v_counted, p_day + INTERVAL 22 HOUR + INTERVAL 15 MINUTE);
    SET v_c = v_c + 1;
  END WHILE;

  -- Expired stock is written off at night (FR-INV-06)
  expiry_loop: LOOP
    SET v_batch = NULL;
    SELECT batch_id, qty_remaining INTO v_batch, v_qty FROM batches
    WHERE qty_remaining > 0 AND expiry_date <= p_day ORDER BY batch_id LIMIT 1;
    IF v_batch IS NULL THEN LEAVE expiry_loop; END IF;
    CALL sp_write_off(v_batch, v_qty, 'EXPIRED', 2, 'Expired on shelf', p_day + INTERVAL 22 HOUR + INTERVAL 30 MINUTE);
  END LOOP;

  -- Now and then something breaks
  IF RAND() < 0.25 THEN
    SET v_batch = NULL;
    SELECT b.batch_id INTO v_batch FROM batches b JOIN products p ON p.product_id = b.product_id
    WHERE b.qty_remaining >= 2 AND p.base_unit = 'pc' ORDER BY RAND() LIMIT 1;
    IF v_batch IS NOT NULL THEN
      CALL sp_write_off(v_batch, 1, 'DAMAGED', 2, 'Broken on shelf', p_day + INTERVAL 20 HOUR);
    END IF;
  END IF;

  -- Monthly spot count of 8 batches, posted by the admin (FR-INV-05)
  IF DAY(p_day) = 15 THEN
    INSERT INTO stock_counts (counted_by, counted_at, status) VALUES (2, p_day + INTERVAL 21 HOUR, 'DRAFT');
    SET v_count = LAST_INSERT_ID();
    INSERT INTO stock_count_lines (stock_count_id, batch_id, system_qty, counted_qty)
    SELECT v_count, x.batch_id, x.qty_remaining,
           IF(RAND() < 0.35,
              GREATEST(0, x.qty_remaining - IF(x.base_unit = 'pc', 1 + FLOOR(RAND() * 3), ROUND(x.qty_remaining * RAND() * 0.03))),
              x.qty_remaining)
    FROM (SELECT b.batch_id, b.qty_remaining, p.base_unit
          FROM batches b JOIN products p ON p.product_id = b.product_id
          WHERE b.qty_remaining > 0 AND (b.expiry_date IS NULL OR b.expiry_date > p_day)
          ORDER BY RAND() LIMIT 8) x;
    CALL sp_post_stock_count(v_count, 1, p_day + INTERVAL 21 HOUR + INTERVAL 30 MINUTE);
  END IF;

  CALL sp_seed_restock(p_day, FALSE);

  -- Mondays: pay what falls due this week; sometimes only half (EC-13)
  IF v_dow = 2 THEN
    INSERT INTO supplier_payments (supplier_id, amount, method_code, reference_no, paid_by, paid_at)
    SELECT supplier_id, ROUND(SUM(unpaid_amount) * IF(RAND() < 0.15, 0.5, 1), 2), 'BANK_TRANSFER',
           CONCAT('IBFT-', UUID_SHORT()), 2, p_day + INTERVAL 11 HOUR
    FROM v_supplier_grn_dues
    WHERE unpaid_amount > 0 AND due_date <= p_day + INTERVAL 7 DAY
    GROUP BY supplier_id
    HAVING SUM(unpaid_amount) >= 10;
  END IF;

  -- Operating expenses (FR-FIN-04)
  IF DAY(p_day) = 1 THEN
    INSERT INTO expenses (expense_category_id, amount, method_code, expense_date, description, recorded_by, created_at) VALUES
      (1, 100000, 'BANK_TRANSFER', p_day, 'Shop rent', 2, p_day + INTERVAL 10 HOUR),
      (2, 175000, 'BANK_TRANSFER', p_day, 'Staff salaries', 2, p_day + INTERVAL 10 HOUR);
  END IF;
  IF DAY(p_day) = 10 THEN
    INSERT INTO expenses (expense_category_id, amount, method_code, expense_date, description, recorded_by, created_at)
    VALUES (3, ROUND(32000 + IF(v_sum, 28000, 0) + RAND() * 6000, -2), 'BANK_TRANSFER', p_day, 'Electricity bill', 2,
            p_day + INTERVAL 12 HOUR);
  END IF;
  IF DAY(p_day) = 20 AND RAND() < 0.7 THEN
    INSERT INTO expenses (expense_category_id, amount, method_code, expense_date, description, recorded_by, created_at)
    VALUES (4, ROUND(4000 + RAND() * 11000, -2), 'CASH', p_day, 'Fridge and AC service', 2, p_day + INTERVAL 15 HOUR);
  END IF;
  IF RAND() < 0.08 THEN
    INSERT INTO expenses (expense_category_id, amount, method_code, expense_date, description, recorded_by, created_at)
    VALUES (5, ROUND(800 + RAND() * 3200, -2), 'CASH', p_day, 'Cleaning supplies', 2, p_day + INTERVAL 16 HOUR);
  END IF;

  CALL sp_expire_points(p_day + INTERVAL 1 DAY);
END$$

CREATE PROCEDURE sp_seed_history(IN p_days INT)
BEGIN
  DECLARE v_start DATE DEFAULT CURDATE() - INTERVAL p_days DAY;
  DECLARE v_day   DATE;
  DECLARE v_n     INT DEFAULT 0;
  SET @seed_failed = 0, @seed_failed_returns = 0;
  CALL sp_seed_restock(v_start, TRUE);        -- opening stock, delivered on day 1
  SET v_day = v_start;
  WHILE v_day < CURDATE() DO
    CALL sp_seed_day(v_day, v_n);
    SET v_day = v_day + INTERVAL 1 DAY;
    SET v_n = v_n + 1;
  END WHILE;
END$$

DELIMITER ;

CALL sp_seed_history(365);

DROP PROCEDURE sp_seed_history;
DROP PROCEDURE sp_seed_day;
DROP PROCEDURE sp_seed_restock;
DROP PROCEDURE sp_seed_receive;
